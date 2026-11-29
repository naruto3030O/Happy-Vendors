import type { Metadata } from "next";
import { PlainPage } from "@/components/hv/plain-page";

export const metadata: Metadata = { title: "Privacy · Happy Vendors" };

export default function Privacy() {
  return (
    <PlainPage title="Your" green="privacy">
      <p>We collect your company, tax, contact and bank details and the documents you upload only to verify you as a supplier and to pay you.</p>
      <p>Your bank account number is stored encrypted and we only ever show its last 4 digits. Documents are kept in private storage and opened only by our verification team, through links that expire after 5 minutes.</p>
      <p>Our AI reads your documents to fill in your form and check them; it never decides on its own. Every decision is made by our rules and, where needed, a person — and every step is logged.</p>
      <p>This is a demonstration application with fictional data.</p>
    </PlainPage>
  );
}
