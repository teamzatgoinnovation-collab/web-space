import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rateLimitOk } from "@/lib/bench";
import { frappeControlEnabled } from "@/lib/frappe-space";
import { callMethod, FrappeAuthError } from "@/lib/frappe-customer";
import { getSid } from "@/lib/require-sid";
import {
  hostnameFromSlug,
  manageClearCache,
  manageInstallApp,
  manageMigrate,
  manageSetPlan,
  manageUninstallApp,
} from "@/lib/site-manage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("install-app"),
    package: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("uninstall-app"),
    package: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("set-plan"),
    plan: z.string().min(1).max(64),
    checkoutSessionId: z.string().min(8).max(256),
    currency: z.enum(["SAR", "INR", "USD"]).optional(),
  }),
  z.object({
    action: z.literal("clear-cache"),
  }),
  z.object({
    action: z.literal("migrate"),
  }),
  z.object({
    action: z.literal("suspend"),
  }),
  z.object({
    action: z.literal("resume"),
  }),
  z.object({
    action: z.literal("delete"),
  }),
]);

export async function POST(req: NextRequest, ctx: Ctx) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (!rateLimitOk(ip, 20)) {
    return NextResponse.json({ ok: false, error: "Too many requests. Please wait." }, { status: 429 });
  }

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }

  try {
    const { slug } = await ctx.params;
    const hostname = hostnameFromSlug(slug);
    const body = parsed.data;

    if (
      frappeControlEnabled() &&
      (body.action === "suspend" || body.action === "resume" || body.action === "delete")
    ) {
      const sid = await getSid();
      if (!sid) {
        return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
      }
      const method =
        body.action === "suspend"
          ? "space.api.v1.space.suspend_site"
          : body.action === "resume"
            ? "space.api.v1.space.resume_site"
            : "space.api.v1.space.delete_site";
      const data = await callMethod(method, { name: slug }, sid);
      return NextResponse.json({
        ok: true,
        action: body.action,
        data,
        controlPlane: "space",
      });
    }

    if (body.action === "suspend" || body.action === "resume" || body.action === "delete") {
      return NextResponse.json(
        { ok: false, error: "Lifecycle actions require SPACE_CONTROL_PLANE=frappe" },
        { status: 400 },
      );
    }

    // With the Space control plane, site work runs there as the signed-in customer (which also
    // checks they own the site). The direct-bench path below is for local mode only.
    if (frappeControlEnabled() && body.action !== "set-plan") {
      const sid = await getSid();
      if (!sid) {
        return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
      }
      const [method, args] =
        body.action === "install-app"
          ? ["install_app", { app_package: body.package }]
          : body.action === "uninstall-app"
            ? ["uninstall_app", { app_package: body.package }]
            : body.action === "migrate"
              ? ["update_site", {}]
              : ["clear_site_cache", {}];
      const data = await callMethod<{ job?: string }>(
        `space.api.v1.space.${method}`,
        { name: slug, ...args },
        sid,
      );
      return NextResponse.json({ ok: true, action: body.action, job: data?.job, controlPlane: "space" });
    }

    if (body.action === "install-app") {
      const result = await manageInstallApp(hostname, body.package);
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }
    if (body.action === "uninstall-app") {
      const result = await manageUninstallApp(hostname, body.package);
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }
    if (body.action === "set-plan") {
      const result = await manageSetPlan(hostname, body.plan, body.checkoutSessionId, body.currency);
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }
    if (body.action === "migrate") {
      const result = await manageMigrate(hostname);
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }
    const result = await manageClearCache(hostname);
    if (!result.ok) return NextResponse.json(result, { status: 400 });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof FrappeAuthError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Action failed",
      },
      { status: 500 },
    );
  }
}
