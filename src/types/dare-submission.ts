export interface SubmitDareRequest {
    dareMint: string;
    submitterWallet: string;
    proofUrl?: string;
    proofIpfsCid?: string;
    description?: string;
    nextLevelConsent?: boolean; // Whether submitter consents to participate in next level dare
}

export interface SubmitDareResponse {
    success: boolean;
    submissionId?: string;
    submitterSlot?: number;
    status?: string;
    error?: string;
}

export interface GetSubmissionsRequest {
    dareMint: string;
    status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WINNER';
}

export interface SubmissionData {
    id: string;
    dareMint: string;
    submitterWallet: string;
    submitterSlot: number;
    proofUrl: string | null;
    proofIpfsCid: string | null;
    description: string | null;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WINNER';
    moderatorNotes: string | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    isVoided?: boolean; // Whether submission is voided (rejected + deleted)
    nextLevelConsent: boolean; // Whether submitter consents to participate in next level dare
    submittedAt: Date;
    updatedAt: Date;

}

export interface GetSubmissionsResponse {
    success: boolean;
    submissions?: SubmissionData[];
    error?: string;
}

export interface ReviewSubmissionRequest {
    submissionId: string;
    moderatorWallet: string;
    action: 'APPROVE' | 'REJECT' | 'SELECT_WINNER';
    notes?: string;
    isVoided?: boolean; // Marks if submission is voided (rejected + deleted), default false
}

export interface ReviewSubmissionResponse {
    success: boolean;
    submission?: SubmissionData;
    error?: string;
}

export enum SubmissionStatus {
    PENDING = 'PENDING',
    APPROVED = 'APPROVED',
    REJECTED = 'REJECTED',
    WINNER = 'WINNER'
}

export enum ReviewAction {
    APPROVE = 'APPROVE',
    REJECT = 'REJECT',
    SELECT_WINNER = 'SELECT_WINNER'
}
