import type { Metadata } from "next";
import { DeleteAccountView } from "./DeleteAccountView";

export const metadata: Metadata = { title: "Delete your account - Scrim" };

export default function Page() {
  return <DeleteAccountView />;
}
