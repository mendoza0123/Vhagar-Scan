import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { storeUser, isManager } from "@/lib/store-user";
import { lexend } from "@/components/store/fonts";
import StoreShell from "@/components/store/StoreShell";

// Server side of the store frame: who is signed in, then the shell around the page.
async function signOutAction() {
  "use server";
  await signOut({ redirectTo: "/login" });
}

export default async function StoreFrame({ children }: { children: React.ReactNode }) {
  const u = await storeUser();
  if (!u) redirect("/login");
  return (
    <div className={lexend.variable}>
      <StoreShell user={{ name: u.name, role: u.role, manager: isManager(u) }} storeName="Vhagar Retail Store · Kalher" signOutAction={signOutAction}>
        {children}
      </StoreShell>
    </div>
  );
}
