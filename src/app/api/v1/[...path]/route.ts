import { dispatch } from "@/server/api";

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => dispatch(req, (await ctx.params).path);

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const dynamic = "force-dynamic";
