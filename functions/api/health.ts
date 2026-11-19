export const onRequestGet = async (): Promise<Response> => {
  return Response.json({ ok: true, runtime: 'cloudflare-pages' });
};
