import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function ActivationTokenRedirect({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  redirect("/member-portal/activate?token=" + encodeURIComponent(token));
}
