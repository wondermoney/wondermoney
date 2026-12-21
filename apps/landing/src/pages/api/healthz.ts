export const prerender = false;

export const GET = () => new Response("ok", {
  headers: { "Cache-Control": "no-store" },
});
