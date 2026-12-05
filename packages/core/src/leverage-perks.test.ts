import { describe, expect, it } from "vite-plus/test";
import { evaluateLeverageAndPerks } from "./leverage-perks.ts";

describe("Dynamic Perks, Benefits & Leverage Evaluator", () => {
  it("dynamically flips Mercury IO, Stripe Capital, Pipe & KH collateral based on live ledger metrics", () => {
    const low = evaluateLeverageAndPerks({
      hasUsLlc: true,
      hasMercuryAccount: true,
      hasIsraeliEntity: true,
      fxIlsPerUsd: 3.65,
      mercuryBalanceUsd: 6_000,
      stripeTtmUsd: 2_000,
      stripeMonthsActive: 1,
      polarTtmUsd: 3_000,
      ilTtmTurnoverIls: 85_000,
      kerenHishtalmutIls: 10_000,
      kerenHishtalmutLiquid: false,
      brokeragePortfolioUsd: 10_000,
    });
    expect(low.items.find((i) => i.id === "mercury-io-float")?.status).toBe("in_progress");
    expect(low.items.find((i) => i.id === "mercury-aws-5k")?.status).toBe("unlocked");
    expect(low.items.find((i) => i.id === "iia-tnufa-grant")?.status).toBe("unlocked");

    const high = evaluateLeverageAndPerks(
      {
        hasUsLlc: true,
        hasMercuryAccount: true,
        hasIsraeliEntity: true,
        fxIlsPerUsd: 3.65,
        mercuryBalanceUsd: 22_000,
        stripeTtmUsd: 18_000,
        stripeMonthsActive: 6,
        polarTtmUsd: 25_000,
        ilTtmTurnoverIls: 220_000,
        kerenHishtalmutIls: 80_000,
        kerenHishtalmutLiquid: true,
        brokeragePortfolioUsd: 100_000,
      },
      new Set(["mercury-aws-5k"]),
    );
    expect(high.items.find((i) => i.id === "mercury-aws-5k")?.status).toBe("claimed");
    expect(high.items.find((i) => i.id === "mercury-io-float")?.status).toBe("unlocked");
    expect(high.items.find((i) => i.id === "stripe-capital")?.status).toBe("unlocked");
    expect(high.items.find((i) => i.id === "pipe-wayflyer-rbf")?.status).toBe("unlocked");
    expect(high.items.find((i) => i.id === "iia-tnufa-grant")?.status).toBe("locked");
    expect(high.items.find((i) => i.id === "kh-collateral-loan")?.numericValueIls).toBe(64_000);
    expect(high.items.find((i) => i.id === "spx-box-spread")?.status).toBe("unlocked");
  });
});
