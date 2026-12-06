import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { getPlan, isExpectedPayment } from "./catalogue.ts";

const key = Deno.env.get("AFRO_STRIPE_SECRET_KEY") ?? "";
const hook = Deno.env.get("AFRO_STRIPE_WEBHOOK_SECRET") ?? "";
const site = Deno.env.get("AFRO_MEMBER_URL") ?? "";
const url = Deno.env.get("SUPABASE_URL")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
const allowed = !!site && !!hook && (live
  ? Deno.env.get("AFRO_ENABLE_LIVE") === "true"
  : key.startsWith("sk_test_") || key.startsWith("rk_test_"));
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
const stripe = allowed ? new Stripe(key, { httpClient: Stripe.createFetchHttpClient() }) : null;
const cryptoProvider = Stripe.createSubtleCryptoProvider();
const origin = site ? new URL(site).origin : "";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const member = (key?: string, value?: string) => {
  const target = new URL(site);
  if (key && value) target.searchParams.set(key, value);
  return target.href;
};

async function requestLogin(email: string) {
  const { error } = await auth.auth.signInWithOtp({
    email, options: { emailRedirectTo: member(), shouldCreateUser: true },
  });
  if (error) throw error;
}

async function sendLogin(sessionId: string, email: string) {
  const claim = await admin.rpc("afro_claim_login_mail", { p_session: sessionId });
  if (claim.error) throw claim.error;
  if (!claim.data) {
    const { data, error } = await admin.from("afro_stripe_orders")
      .select("login_sent_at,reversed_at").eq("session_id", sessionId).single();
    if (error || (!data.login_sent_at && !data.reversed_at)) throw new Error("Message en cours ou en attente");
    return;
  }
  try {
    await requestLogin(email);
  } catch (error) {
    await admin.from("afro_stripe_orders").update({ sending_until: null }).eq("session_id", sessionId);
    console.warn("Envoi du lien AfroCuisine reporté");
    throw error;
  }
  const result = await admin.from("afro_stripe_orders").update({
    login_sent_at: new Date().toISOString(), sending_until: null,
  }).eq("session_id", sessionId);
  if (result.error) throw result.error;
}

async function webhook(req: Request, provider: Stripe) {
  const signature = req.headers.get("Stripe-Signature");
  if (!signature) return json({ error: "Signature Stripe manquante." }, 400);
  let event: Stripe.Event;
  try {
    event = await provider.webhooks.constructEventAsync(await req.text(), signature, hook, undefined, cryptoProvider);
  } catch {
    return json({ error: "Signature Stripe invalide." }, 400);
  }
  if (event.livemode !== live) return json({ received: true });

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const record = event.data.object;
    if (record.metadata?.product !== "afrocuisine-pass-v1") return json({ received: true });
    const session = await provider.checkout.sessions.retrieve(record.id);
    if (!isExpectedPayment(session, live)) return json({ received: true });
    const email = session.customer_details?.email?.trim().toLowerCase();
    const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (!email || !intent) throw new Error("Coordonnées de commande manquantes");
    const { error } = await admin.rpc("afro_register_stripe_order", {
      p_session: session.id, p_intent: intent, p_email: email,
      p_plan: session.metadata?.afro_plan,
      p_paid_at: new Date(event.created * 1000).toISOString(),
    });
    if (error) throw error;
    await sendLogin(session.id, email);
  }

  if (event.type === "charge.refunded") {
    const charge = event.data.object;
    if (charge.amount_refunded >= charge.amount && typeof charge.payment_intent === "string") {
      const intent = await provider.paymentIntents.retrieve(charge.payment_intent);
      if (intent.metadata?.product === "afrocuisine-pass-v1") {
        const { error } = await admin.rpc("afro_reverse_stripe_order", { p_intent: intent.id });
        if (error) throw error;
      }
    }
  }
  return json({ received: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  if (!stripe) return json({ error: "Le paiement AfroCuisine n’est pas encore ouvert." }, 503);
  const action = new URL(req.url).pathname.split("/").pop();
  try {
    if (action === "webhook") return await webhook(req, stripe);
    if (req.headers.get("Origin") !== origin) return json({ error: "Origine non autorisée." }, 403);
    if (action === "checkout") {
      const input = await req.json().catch(() => null);
      const plan = getPlan(input?.plan);
      if (!plan) return json({ error: "Formule inconnue." }, 400);
      const metadata = { product: "afrocuisine-pass-v1", afro_plan: input.plan };
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        locale: "fr",
        line_items: [{ quantity: 1, price_data: {
          currency: "eur", unit_amount: plan.amount,
          product_data: { name: "AfroCuisine Pas à Pas · " + plan.duration, description: "Accès prépayé, sans renouvellement automatique." },
        } }],
        metadata,
        payment_intent_data: { metadata },
        success_url: member("paiement", "ok"),
        cancel_url: member("paiement", "annule"),
      });
      if (!session.url) throw new Error("Stripe Checkout sans URL");
      return json({ url: session.url });
    }

    if (action === "connexion") {
      const input = await req.json().catch(() => null);
      const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({ error: "Adresse e-mail invalide." }, 400);
      }
      const order = await admin.from("afro_stripe_orders").select("session_id,login_sent_at")
        .eq("email", email).is("reversed_at", null).gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false }).limit(1).maybeSingle();
      if (order.error) throw order.error;
      if (order.data) {
        try {
          if (order.data.login_sent_at) await requestLogin(email);
          else await sendLogin(order.data.session_id, email);
        } catch (error) {
          if (typeof error === "object" && error !== null && "status" in error && error.status === 429) {
            return json({ error: "La limite d’envoi d’e-mails est atteinte. Réessaie plus tard. Ton achat reste enregistré." }, 429);
          }
          throw error;
        }
      }
      return json({ requested: true });
    }

    if (action === "bibliotheque") {
      const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return json({ error: "Connexion requise." }, 401);
      const { data: { user }, error } = await admin.auth.getUser(token);
      if (error || !user?.email || !user.email_confirmed_at) return json({ error: "Connexion requise." }, 401);
      const orders = await admin.from("afro_stripe_orders").select("expires_at")
        .eq("email", user.email.toLowerCase()).is("reversed_at", null).gt("expires_at", new Date().toISOString())
        .order("expires_at", { ascending: false }).limit(1);
      if (orders.error) throw orders.error;
      if (!orders.data.length) return json({ error: "Aucun accès actif pour cette adresse." }, 403);
      const bucket = admin.storage.from("afrocuisine-prive");
      const [guide, ateliers] = await Promise.all([
        bucket.createSignedUrl("Guide-AfroCuisine-Pas-a-Pas.pdf", 60, { download: true }),
        bucket.createSignedUrl("Ateliers-AfroCuisine.html", 60),
      ]);
      if (guide.error || ateliers.error) throw guide.error || ateliers.error;
      return json({ expires_at: orders.data[0].expires_at, guide: guide.data.signedUrl, ateliers: ateliers.data.signedUrl });
    }
    return json({ error: "Route inconnue." }, 404);
  } catch {
    console.error("Échec du traitement AfroCuisine", action);
    return json({ error: "Le service est temporairement indisponible." }, 503);
  }
});
