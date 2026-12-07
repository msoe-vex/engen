export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return new Response(null, { status: 400 });
  let form: FormData;
  try { form = await request.formData(); } catch { return new Response(null, { status: 400 }); }
  if (form.get("List-Unsubscribe") !== "One-Click") return new Response(null, { status: 400 });
  const coreUrl = (process.env.CORE_API_INTERNAL_URL || process.env.CORE_API_URL || process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:8080").replace(/\/$/, "");
  try {
    const response = await fetch(`${coreUrl}/email/unsubscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), cache: "no-store" });
    return new Response(null, { status: response.ok ? 200 : response.status, headers: { "cache-control": "no-store" } });
  } catch { return new Response(null, { status: 502 }); }
}
