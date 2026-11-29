import type { Metadata } from "next";
import { PlainPage } from "@/components/hv/plain-page";

export const metadata: Metadata = { title: "Terms · Happy Vendors" };

export default function Terms() {
  return (
    <PlainPage title="Terms of" green="use">
      <p>By applying you confirm the details and documents you submit are genuine and belong to your business.</p>
      <p>We may ask you to correct or add information before we can approve your application. Approval lets us place orders with you; it is not a promise of business.</p>
      <p>This is a demonstration application with fictional data.</p>
    </PlainPage>
  );
}
