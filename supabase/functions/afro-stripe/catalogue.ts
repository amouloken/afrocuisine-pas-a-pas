export const PLANS = {
  week: { amount: 100, duration: "1 semaine" },
  fortnight: { amount: 200, duration: "2 semaines" },
  month: { amount: 500, duration: "1 mois" },
  quarter: { amount: 1000, duration: "3 mois" },
  year: { amount: 2000, duration: "1 an" },
} as const;

export function getPlan(code: unknown) {
  return typeof code === "string" && Object.hasOwn(PLANS, code)
    ? PLANS[code as keyof typeof PLANS]
    : null;
}

export function isExpectedPayment(
  session: { mode?: string; payment_status?: string; amount_total?: number | null;
    currency?: string | null; metadata?: Record<string, string> | null; livemode?: boolean },
  live: boolean,
) {
  const plan = getPlan(session.metadata?.afro_plan);
  return !!plan && session.metadata?.product === "afrocuisine-pass-v1"
    && session.mode === "payment" && session.payment_status === "paid"
    && session.amount_total === plan.amount && session.currency === "eur" && session.livemode === live;
}
