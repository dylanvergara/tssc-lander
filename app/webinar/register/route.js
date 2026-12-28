import { getCurrentWebinar, registerPath } from '../../../lib/webinar';

export function GET() {
  if (!getCurrentWebinar()) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(null, {
    status: 307,
    headers: { Location: registerPath() },
  });
}
