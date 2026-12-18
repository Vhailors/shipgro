import { cookies } from "next/headers";
import { Id } from "@loop/contracts";

/** Serves a room attachment with the signed-in person's own access, which the room API checks. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; artifact: string }> },
) {
  const { id, artifact } = await params,
    tenant = Id.safeParse(new URL(request.url).searchParams.get("tenant")),
    project = Id.safeParse(id),
    file = Id.safeParse(artifact);
  if (!tenant.success || !project.success || !file.success || !process.env.ROOM_API)
    return new Response(null, { status: 404 });
  const session = (await cookies()).get("session")?.value ?? "";
  const res = await fetch(
    new URL(`/projects/${tenant.data}/${project.data}/artifacts/${file.data}`, process.env.ROOM_API),
    { headers: { authorization: "Bearer " + session }, cache: "no-store", redirect: "error" },
  );
  if (!res.ok) return new Response(null, { status: res.status === 401 ? 401 : 404 });
  return new Response(res.body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "cache-control": "private, no-store",
    },
  });
}
