import { afterEach, expect, it, vi } from "vitest";
import { loadVendorRun } from "./run-history";
import { GET } from "@/app/api/vendor/runs/[id]/route";

const { sessionFrom, adminFrom, getCurrentProfile } = vi.hoisted(() => ({
  sessionFrom: vi.fn(),
  adminFrom: vi.fn(),
  getCurrentProfile: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getCurrentProfile }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: sessionFrom }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: adminFrom }) }));

const RUN_ID = "aaaaaaaa-bbbb-cccc-dddd-000000000001";
const OWNER_ID = "aaaaaaaa-bbbb-cccc-dddd-000000000002";
const request = new Request("https://app.example/api/vendor/runs/fixture");

function runQuery(data: unknown) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockReturnThis(),
    overrideTypes: vi.fn().mockResolvedValue({ data, error: null }),
  };
  sessionFrom.mockReturnValue(query);
  return query;
}

afterEach(() => vi.resetAllMocks());

it("does not read privileged stages when the run is outside the vendor's ownership", async () => {
  const query = runQuery(null);
  expect(await loadVendorRun(RUN_ID, OWNER_ID)).toBeNull();
  expect(query.eq).toHaveBeenCalledWith("submissions.vendors.owner_profile_id", OWNER_ID);
  expect(adminFrom).not.toHaveBeenCalled();
});

it("returns stage progress while omitting risk details, raw statuses, and internal recommendations", async () => {
  getCurrentProfile.mockResolvedValue({ id: OWNER_ID, role: "vendor" });
  runQuery({
    id: RUN_ID,
    status: "completed",
    trigger: "submit",
    decision: "rejected",
    submissions: { version: 1, vendors: { id: "fixture-application", legal_name: "Fixture supplier" } },
  });
  const order = vi.fn().mockResolvedValue({
    data: [
      { order: 11, key: "risk", label: "Staff risk label", status: "failed", summary: "Staff detail", output: { confidential: true } },
      { order: 12, key: "priority", label: "Priority", status: "running", summary: "Staff detail" },
    ],
    error: null,
  });
  adminFrom.mockReturnValue({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order });
  const response = await GET(request, { params: Promise.resolve({ id: RUN_ID }) });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const payload = await response.json();
  expect(payload).not.toHaveProperty("application");
  expect(payload.run.decision).toBeNull();
  expect(payload.stages).toMatchObject([
    { label: "Additional verification", status: "completed", summary: null, output: null },
    { label: "Priority", status: "running", summary: null, output: null },
  ]);
  expect(JSON.stringify(payload)).not.toMatch(/Staff detail|Staff risk label|confidential/);
});

it.each([null, { role: "requester" }])("denies access without an active vendor role", async (profile) => {
  getCurrentProfile.mockResolvedValue(profile);
  const response = await GET(request, { params: Promise.resolve({ id: RUN_ID }) });
  expect(response.status).toBe(401);
  expect(sessionFrom).not.toHaveBeenCalled();
});
