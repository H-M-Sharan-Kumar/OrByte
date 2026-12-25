import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { facultyForToken, SESSION_COOKIE } from "./auth";

/** For server-rendered pages: the signed-in faculty, or a redirect to the login page. */
export async function requireFaculty() {
  const me = await facultyForToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!me) redirect("/login");
  return me;
}

export async function currentFaculty() {
  return facultyForToken((await cookies()).get(SESSION_COOKIE)?.value);
}
