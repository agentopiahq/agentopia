import { docsPages } from '@/docs/source';
import { agentResponse, llmsFullTxt } from '@/markdown';

export const dynamic = 'force-static';

export const GET = async () => agentResponse(await llmsFullTxt(docsPages()), 'text/plain');
