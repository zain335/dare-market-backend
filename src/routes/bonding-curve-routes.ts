import express from "express";
import { PublicKey } from "@solana/web3.js";
import { findDareStatePDA } from "../utils/dare-utils";
import { BuyService } from "../services/buy-service";
import { Connection, Keypair } from "@solana/web3.js";
import { DareConfiguration } from "../types/dare";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";

const router = express.Router();

const rpcUrl = process.env.SOLANA_RPC_URL || "http://localhost:8899";
const connection = new Connection(rpcUrl, "confirmed");

const feeRecipientStr =
  process.env.FEE_RECIPIENT ||
  process.env.FEE_RECIPIENT_ADDRESS ||
  "GiUyeaAkjZzBsMr16BW8SS242rh5UzGqF59BM2GT3cs3";
const tokenProgramStr = process.env.TOKEN_PROGRAM_ID;
const resolvedTokenProgram = tokenProgramStr
  ? new PublicKey(tokenProgramStr)
  : TOKEN_2022_PROGRAM_ID;

const config: DareConfiguration = {
  feeRecipient: new PublicKey(feeRecipientStr),
  tokenProgram: resolvedTokenProgram,
  darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
  darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
};

const backendWallet = Keypair.generate();
const buyService = new BuyService(connection, config, backendWallet);

router.get("/state/:tokenMint", async (req, res) => {
  try {
    const { tokenMint } = req.params;
    const modeParam = (req.query.mode as string | undefined)?.toLowerCase();
    const mode =
      modeParam === "sol" || modeParam === "volume" ? modeParam : "both";

    if (!tokenMint) {
      return res
        .status(400)
        .json({ success: false, error: "Missing tokenMint parameter" });
    }

    let mintPubkey: PublicKey;
    try {
      mintPubkey = new PublicKey(tokenMint);
    } catch {
      return res
        .status(400)
        .json({ success: false, error: "Invalid token mint format" });
    }

    const [dareStatePDA] = await findDareStatePDA(mintPubkey);
    const dareStateAccount = await (
      buyService as any
    ).program.account.dare.fetch(dareStatePDA);

    const toBigInt = (value: any): bigint => {
      if (typeof value === "bigint") return value;
      if (typeof value === "number") return BigInt(value);
      if (value?.toString) return BigInt(value.toString());
      throw new Error("Unsupported numeric type");
    };

    const v0 = toBigInt(dareStateAccount.v0);
    const v1 = toBigInt(dareStateAccount.v1);
    const reserve0 = toBigInt(dareStateAccount.reserve0);
    const reserve1 = toBigInt(dareStateAccount.reserve1);
    const migrationThreshold = toBigInt(dareStateAccount.migrationThreshold);

    const calcBps = (numerator: bigint, denominator: bigint): number => {
      if (denominator === 0n || numerator <= 0n) return 0;
      const raw = (numerator * 10000n) / denominator;
      if (raw <= 0n) return 0;
      if (raw >= 10000n) return 10000;
      return Number(raw);
    };

    const totalVirtual = v0 + v1;
    const volumeBps = calcBps(v1, totalVirtual);
    const solBps = calcBps(reserve0, migrationThreshold);

    const buildPercentObj = (kind: "sol" | "volume", percentBps: number) => ({
      mode: kind,
      percentBps,
      percent: percentBps / 100,
    });

    const response: any = {
      success: true,
      tokenMint,
      dareState: dareStatePDA.toBase58(),
      raw: {
        v0: v0.toString(),
        v1: v1.toString(),
        reserve0: reserve0.toString(),
        reserve1: reserve1.toString(),
        migrationThreshold: migrationThreshold.toString(),
      },
    };

    if (mode === "both" || mode === "volume") {
      response.progressByVolume = {
        ...buildPercentObj("volume", volumeBps),
        virtualBought: v1.toString(),
        virtualTotal: totalVirtual.toString(),
      };
    }

    if (mode === "both" || mode === "sol") {
      response.progressBySol = {
        ...buildPercentObj("sol", solBps),
        reserve: reserve0.toString(),
        threshold: migrationThreshold.toString(),
      };
    }

    res.json(response);
  } catch (error) {
    console.error("Error fetching curve metrics:", error);
    res
      .status(500)
      .json({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch curve metrics",
      });
  }
});

export default router;
