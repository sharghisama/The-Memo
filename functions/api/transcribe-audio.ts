import { transcribeAudioWithAi } from '../../server/aiHandlers.ts';

interface PagesContext {
  request: Request;
  env: {
    GEMINI_API_KEY?: string;
  };
}

export const onRequestPost = async (context: PagesContext): Promise<Response> => {
  let body: Record<string, unknown> = {};
  try {
    body = (await context.request.json()) as Record<string, unknown>;
  } catch {
    return Response.json(
      { error: 'ساختار درخواست ارسالی معتبر نیست (JSON نامعتبر).' },
      { status: 400 }
    );
  }

  const result = await transcribeAudioWithAi(body, context.env?.GEMINI_API_KEY);
  return Response.json(result.body, { status: result.status });
};
