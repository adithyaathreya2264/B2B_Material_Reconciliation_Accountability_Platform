export function unavailable(): Response {
  return Response.json({ error: { code: "SERVICE_UNAVAILABLE", message: "Service setup is incomplete. Please try again later." } },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
}
