import { PrismaClient } from "@prisma/client";
import { Connection, PublicKey, Keypair } from "@solana/web3.js";
import {
  VotingSessionCreateData,
  SubmissionCreateData,
  CreateVotingSessionResponse,
  CreateSubmissionResponse,
  GetVotingSessionResponse,
  CreateVoteResponse,
  ApproveSubmissionResponse,
  GetVotingResultsResponse,
  VotingSessionStatus,
  NextLevelSubmissionInfo,
  DEFAULT_SUBMISSION_DEADLINE_HOURS,
  DEFAULT_VOTING_TIMEOUT_MINS,
  DEFAULT_MIN_VOTES_TO_WIN,
} from "../types/next-level-dare";
import { DareConfiguration } from "../types/dare";
import {
  convertSolToLamports,
  convertLamportsToSol,
  ValidationError,
} from "../utils/dare-utils";

export class NextLevelVotingService {
  private prisma: PrismaClient;
  private connection: Connection;
  private config: DareConfiguration;
  private wallet: Keypair;

  constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    this.prisma = new PrismaClient();
    this.connection = connection;
    this.config = config;
    this.wallet = wallet;
  }

  // ---------- Voting Session Management ----------

  async createVotingSession(
    data: VotingSessionCreateData
  ): Promise<CreateVotingSessionResponse> {
    try {
      // Validate parent dare exists and is completed
      const parentDare = await this.prisma.dare.findUnique({
        where: { mint: data.parentDareMint },
      });

      if (!parentDare) {
        throw new ValidationError("Parent dare not found");
      }

      if (parentDare.status !== "completed") {
        throw new ValidationError(
          "Parent dare must be completed to create next level session"
        );
      }

      // Check if voting session already exists for this dare
      const existingSession = await this.prisma.votingSession.findUnique({
        where: { parentDareMint: data.parentDareMint },
      });

      if (existingSession) {
        throw new ValidationError(
          "Voting session already exists for this dare"
        );
      }

      // Calculate deadlines
      const submissionDeadline = new Date();
      submissionDeadline.setHours(
        submissionDeadline.getHours() + data.submissionDeadlineHours
      );

      const votingSession = await this.prisma.votingSession.create({
        data: {
          parentDareMint: data.parentDareMint,
          status: "SUBMISSIONS_OPEN",
          submissionDeadline,
          minVotesToWin: data.minVotesToWin,
          votingTimeoutMins: data.votingTimeoutMins,
        },
      });

      return {
        success: true,
        votingSession: {
          id: votingSession.id,
          parentDareMint: votingSession.parentDareMint,
          status: votingSession.status,
          submissionDeadline:
            votingSession.submissionDeadline?.toISOString() || "",
          minVotesToWin: votingSession.minVotesToWin,
          votingTimeoutMins: votingSession.votingTimeoutMins,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  async getVotingSession(sessionId: string): Promise<GetVotingSessionResponse> {
    try {
      const session = await this.prisma.votingSession.findUnique({
        where: { id: sessionId },
        include: {
          submissions: {
            include: {
              votes: true,
            },
            orderBy: {
              voteScore: "desc",
            },
          },
        },
      });

      if (!session) {
        throw new ValidationError("Voting session not found");
      }

      return {
        success: true,
        votingSession: {
          id: session.id,
          parentDareMint: session.parentDareMint,
          status: session.status,
          createdAt: session.createdAt.toISOString(),
          submissionDeadline: session.submissionDeadline?.toISOString(),
          votingDeadline: session.votingDeadline?.toISOString(),
          winnerSubmissionId: session.winnerSubmissionId || undefined,
          minVotesToWin: session.minVotesToWin,
          votingTimeoutMins: session.votingTimeoutMins,
          projectFunded: session.projectFunded,
          submissions: session.submissions.map((submission) => ({
            id: submission.id,
            submitterId: submission.submitterId,
            title: submission.title,
            description: submission.description,
            rules: submission.rules,
            ipfsCid: submission.ipfsCid || undefined,
            proposedPayout: submission.proposedPayout.toString(),
            proposedPayoutSol: convertLamportsToSol(submission.proposedPayout),
            safetyApproved: submission.safetyApproved,
            upvotes: submission.upvotes,
            downvotes: submission.downvotes,
            voteScore: submission.voteScore,
            createdAt: submission.createdAt.toISOString(),
            isStreamOnly: submission.isStreamOnly,
          })),
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  async getActiveVotingSessions(): Promise<GetVotingSessionResponse[]> {
    try {
      const sessions = await this.prisma.votingSession.findMany({
        where: {
          status: {
            in: ["SUBMISSIONS_OPEN", "VOTING_OPEN"],
          },
        },
        include: {
          submissions: {
            include: {
              votes: true,
            },
            orderBy: {
              voteScore: "desc",
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      return sessions.map((session) => ({
        success: true,
        votingSession: {
          id: session.id,
          parentDareMint: session.parentDareMint,
          status: session.status,
          createdAt: session.createdAt.toISOString(),
          submissionDeadline: session.submissionDeadline?.toISOString(),
          votingDeadline: session.votingDeadline?.toISOString(),
          winnerSubmissionId: session.winnerSubmissionId || undefined,
          minVotesToWin: session.minVotesToWin,
          votingTimeoutMins: session.votingTimeoutMins,
          projectFunded: session.projectFunded,
          submissions: session.submissions.map((submission) => ({
            id: submission.id,
            submitterId: submission.submitterId,
            title: submission.title,
            description: submission.description,
            rules: submission.rules,
            ipfsCid: submission.ipfsCid || undefined,
            proposedPayout: submission.proposedPayout.toString(),
            proposedPayoutSol: convertLamportsToSol(submission.proposedPayout),
            safetyApproved: submission.safetyApproved,
            upvotes: submission.upvotes,
            downvotes: submission.downvotes,
            voteScore: submission.voteScore,
            createdAt: submission.createdAt.toISOString(),
            isStreamOnly: submission.isStreamOnly,
          })),
        },
      }));
    } catch (error) {
      return [
        {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        },
      ];
    }
  }

  // ---------- Submission Management ----------

  async createSubmission(
    data: SubmissionCreateData
  ): Promise<CreateSubmissionResponse> {
    try {
      // Validate voting session exists and is accepting submissions
      const session = await this.prisma.votingSession.findUnique({
        where: { id: data.votingSessionId },
      });

      if (!session) {
        throw new ValidationError("Voting session not found");
      }

      if (session.status !== "SUBMISSIONS_OPEN") {
        throw new ValidationError("Submission period is closed");
      }

      // Check submission deadline
      if (
        session.submissionDeadline &&
        new Date() > session.submissionDeadline
      ) {
        throw new ValidationError("Submission deadline has passed");
      }

      // Validate submitter wallet format
      try {
        new PublicKey(data.submitterId);
      } catch {
        throw new ValidationError("Invalid submitter wallet address");
      }

      // Create submission (safety check will be performed separately)
      const submission = await this.prisma.nextLevelSubmission.create({
        data: {
          votingSessionId: data.votingSessionId,
          submitterId: data.submitterId,
          title: data.title,
          description: data.description,
          rules: data.rules,
          ipfsCid: data.ipfsCid,
          proposedPayout: data.proposedPayoutLamports,
          isStreamOnly: data.isStreamOnly,
          safetyApproved: false, // Requires manual approval
        },
      });

      return {
        success: true,
        submission: {
          id: submission.id,
          votingSessionId: submission.votingSessionId,
          submitterId: submission.submitterId,
          title: submission.title,
          description: submission.description,
          rules: submission.rules,
          ipfsCid: submission.ipfsCid || undefined,
          proposedPayout: submission.proposedPayout.toString(),
          safetyApproved: submission.safetyApproved,
          upvotes: submission.upvotes,
          downvotes: submission.downvotes,
          voteScore: submission.voteScore,
          isStreamOnly: submission.isStreamOnly,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  async approveSubmission(
    submissionId: string,
    moderatorPublicKey: string
  ): Promise<ApproveSubmissionResponse> {
    try {
      // Validate moderator
      const moderator = await this.prisma.moderator.findUnique({
        where: { pubkey: moderatorPublicKey },
      });

      if (!moderator || !moderator.isEnabled) {
        throw new ValidationError(
          "Unauthorized: Invalid or disabled moderator"
        );
      }

      // Update submission safety status
      const submission = await this.prisma.nextLevelSubmission.update({
        where: { id: submissionId },
        data: {
          safetyApproved: true,
          safetyCheckedAt: new Date(),
        },
      });

      return {
        success: true,
        submission: {
          id: submission.id,
          safetyApproved: submission.safetyApproved,
          safetyCheckedAt: submission.safetyCheckedAt?.toISOString() || "",
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  // ---------- Voting Management ----------

  async createVote(
    submissionId: string,
    voterWallet: string,
    voteType: "UPVOTE" | "DOWNVOTE"
  ): Promise<CreateVoteResponse> {
    try {
      // Validate voter wallet format
      try {
        new PublicKey(voterWallet);
      } catch {
        throw new ValidationError("Invalid voter wallet address");
      }

      // Get submission with session info
      const submission = await this.prisma.nextLevelSubmission.findUnique({
        where: { id: submissionId },
        include: {
          votingSession: true,
        },
      });

      if (!submission) {
        throw new ValidationError("Submission not found");
      }

      const session = submission.votingSession;

      if (session.status !== "VOTING_OPEN") {
        throw new ValidationError("Voting is not currently open");
      }

      // Check voting deadline
      if (session.votingDeadline && new Date() > session.votingDeadline) {
        throw new ValidationError("Voting deadline has passed");
      }

      if (!submission.safetyApproved) {
        throw new ValidationError("Cannot vote on unapproved submission");
      }

      // Check if user has already voted on this submission
      const existingVote = await this.prisma.submissionVote.findUnique({
        where: {
          submissionId_voterWallet: {
            submissionId: submissionId,
            voterWallet: voterWallet,
          },
        },
      });

      let vote;
      let updatedSubmission;

      if (existingVote) {
        // Update existing vote if different
        if (existingVote.voteType !== voteType) {
          [vote, updatedSubmission] = await this.prisma.$transaction(async (tx) => {
            const updatedVote = await tx.submissionVote.update({
              where: { id: existingVote.id },
              data: { voteType: voteType },
            });
            const updatedSub = await this.updateSubmissionVoteCountsInTx(tx, submissionId);
            return [updatedVote, updatedSub];
          });
        } else {
          return {
            success: false,
            error: "You have already cast this type of vote on this submission",
          };
        }
      } else {
        // Create new vote
        [vote, updatedSubmission] = await this.prisma.$transaction(async (tx) => {
          const newVote = await tx.submissionVote.create({
            data: {
              votingSessionId: session.id,
              submissionId: submissionId,
              voterWallet: voterWallet,
              voteType: voteType,
            },
          });
          const updatedSub = await this.updateSubmissionVoteCountsInTx(tx, submissionId);
          return [newVote, updatedSub];
        });
      }

      // Check if this vote triggers a win condition
      const sessionUpdate = await this.checkWinCondition(
        session.id,
        updatedSubmission
      );

      return {
        success: true,
        vote: {
          id: vote.id,
          submissionId: vote.submissionId,
          voterWallet: vote.voterWallet,
          voteType: vote.voteType,
          createdAt: vote.createdAt.toISOString(),
        },
        submission: {
          upvotes: updatedSubmission.upvotes,
          downvotes: updatedSubmission.downvotes,
          voteScore: updatedSubmission.voteScore,
        },
        sessionUpdate,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  private async updateSubmissionVoteCounts(submissionId: string) {
    // Count votes for this submission
    const [upvoteCount, downvoteCount] = await Promise.all([
      this.prisma.submissionVote.count({
        where: { submissionId, voteType: "UPVOTE" },
      }),
      this.prisma.submissionVote.count({
        where: { submissionId, voteType: "DOWNVOTE" },
      }),
    ]);

    const voteScore = upvoteCount - downvoteCount;

    return this.prisma.nextLevelSubmission.update({
      where: { id: submissionId },
      data: {
        upvotes: upvoteCount,
        downvotes: downvoteCount,
        voteScore: voteScore,
      },
    });
  }

  private async updateSubmissionVoteCountsInTx(tx: any, submissionId: string) {
    // Count votes for this submission within transaction
    const [upvoteCount, downvoteCount] = await Promise.all([
      tx.submissionVote.count({
        where: { submissionId, voteType: "UPVOTE" },
      }),
      tx.submissionVote.count({
        where: { submissionId, voteType: "DOWNVOTE" },
      }),
    ]);

    const voteScore = upvoteCount - downvoteCount;

    return tx.nextLevelSubmission.update({
      where: { id: submissionId },
      data: {
        upvotes: upvoteCount,
        downvotes: downvoteCount,
        voteScore: voteScore,
      },
    });
  }

  async getVotingResults(sessionId: string): Promise<GetVotingResultsResponse> {
    try {
      const session = await this.prisma.votingSession.findUnique({
        where: { id: sessionId },
        include: {
          submissions: {
            orderBy: {
              voteScore: "desc",
            },
          },
        },
      });

      if (!session) {
        throw new ValidationError("Voting session not found");
      }

      const winner = session.winnerSubmissionId
        ? session.submissions.find((s) => s.id === session.winnerSubmissionId)
        : null;

      return {
        success: true,
        results: {
          sessionId: session.id,
          status: session.status,
          submissions: session.submissions.map((sub) => ({
            id: sub.id,
            submitterId: sub.submitterId,
            upvotes: sub.upvotes,
            downvotes: sub.downvotes,
            voteScore: sub.voteScore,
            safetyApproved: sub.safetyApproved,
          })),
          winner: winner
            ? {
                submissionId: winner.id,
                voteScore: winner.voteScore,
                winMethod:
                  winner.voteScore >= session.minVotesToWin
                    ? "THRESHOLD_REACHED"
                    : "TIME_EXPIRED",
              }
            : undefined,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  // ---------- Session State Management ----------

  async startVotingPhase(sessionId: string): Promise<void> {
    const votingDeadline = new Date();
    votingDeadline.setMinutes(
      votingDeadline.getMinutes() + DEFAULT_VOTING_TIMEOUT_MINS
    );

    await this.prisma.votingSession.update({
      where: { id: sessionId },
      data: {
        status: "VOTING_OPEN",
        votingDeadline,
      },
    });
  }

  async checkExpiredSessions(): Promise<void> {
    // Check for sessions that should transition to voting
    const submissionsExpired = await this.prisma.votingSession.findMany({
      where: {
        status: "SUBMISSIONS_OPEN",
        submissionDeadline: {
          lte: new Date(),
        },
      },
    });

    for (const session of submissionsExpired) {
      await this.startVotingPhase(session.id);
    }

    // Check for voting sessions that have timed out
    const votingExpired = await this.prisma.votingSession.findMany({
      where: {
        status: "VOTING_OPEN",
        votingDeadline: {
          lte: new Date(),
        },
      },
      include: {
        submissions: {
          orderBy: {
            voteScore: "desc",
          },
          take: 1,
        },
      },
    });

    for (const session of votingExpired) {
      const winner = session.submissions?.[0];
      if (winner) {
        await this.declareWinner(session.id, winner.id);
      } else {
        // No submissions - close session
        await this.prisma.votingSession.update({
          where: { id: session.id },
          data: { status: "VOTING_CLOSED" },
        });
      }
    }
  }

  // ---------- Private Helper Methods ----------

  private async checkWinCondition(
    sessionId: string,
    submission: any
  ): Promise<{ status: string; winnerSubmissionId?: string } | undefined> {
    const session = await this.prisma.votingSession.findUnique({
      where: { id: sessionId },
    });

    if (!session) return undefined;

    // Check if submission reached vote threshold (based on positive score)
    if (submission.voteScore >= session.minVotesToWin) {
      await this.declareWinner(sessionId, submission.id);
      return {
        status: "WINNER_SELECTED",
        winnerSubmissionId: submission.id,
      };
    }

    return undefined;
  }

  private async declareWinner(
    sessionId: string,
    winnerId: string
  ): Promise<void> {
    await this.prisma.votingSession.update({
      where: { id: sessionId },
      data: {
        status: "WINNER_SELECTED",
        winnerSubmissionId: winnerId,
        projectFunded: true,
      },
    });
  }

  // ---------- Additional Query Methods ----------

  async getSubmissionsByParentDare(
    parentDareMint: string,
    sortBy: "newest" | "most-votes" = "most-votes"
  ): Promise<{
    success: boolean;
    submissions?: NextLevelSubmissionInfo[];
    votingSession?: { id: string; status: string };
    error?: string;
  }> {
    try {
      const session = await this.prisma.votingSession.findUnique({
        where: { parentDareMint },
        include: {
          submissions: {
            where: { safetyApproved: true }, // Only show approved submissions
            orderBy:
              sortBy === "newest"
                ? { createdAt: "desc" }
                : { voteScore: "desc" },
          },
        },
      });

      if (!session) {
        return {
          success: false,
          error: "No voting session found for this dare",
        };
      }

      return {
        success: true,
        votingSession: {
          id: session.id,
          status: session.status,
        },
        submissions: session.submissions.map((submission) => ({
          id: submission.id,
          submitterId: submission.submitterId,
          title: submission.title,
          description: submission.description,
          rules: submission.rules,
          ipfsCid: submission.ipfsCid || undefined,
          proposedPayout: submission.proposedPayout.toString(),
          proposedPayoutSol: convertLamportsToSol(submission.proposedPayout),
          safetyApproved: submission.safetyApproved,
          upvotes: submission.upvotes,
          downvotes: submission.downvotes,
          voteScore: submission.voteScore,
          createdAt: submission.createdAt.toISOString(),
          isStreamOnly: submission.isStreamOnly,
        })),
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  async cleanup(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
