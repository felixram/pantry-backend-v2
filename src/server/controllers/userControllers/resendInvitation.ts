import z from "zod";
import { clerkClient } from "@clerk/express";
import { adminMutation } from "../../trpc.ts";
import { TRPCError } from "@trpc/server";
import { ROLES } from "../../../types/user.ts";

function invitationLocationId(publicMetadata: unknown): string | null {
  const locationId = (publicMetadata as Record<string, unknown> | undefined)
    ?.location_id;
  return typeof locationId === "string" ? locationId : null;
}

// Clerk only carries a coarse admin/member role (see toClerkOrgRole in
// types/user.ts) — the real ADMIN/MANAGER/USER role travels in
// publicMetadata instead, same as location_id above.
function invitationAppRole(publicMetadata: unknown): string | null {
  const role = (publicMetadata as Record<string, unknown> | undefined)
    ?.app_role;
  return typeof role === "string" ? role : null;
}

/**
 * Revoke and recreate a pending Clerk org invitation for an email, which
 * resends the invite email. There's no local "pending user" row anymore —
 * a pending invite lives entirely in Clerk until accepted, at which point
 * the organizationMembership.created webhook creates the local User row.
 *
 * MANAGER can only invite (and therefore only resend) USER-role invitations
 * at their own location, same restriction as invite.ts.
 */
export const resendInvitationProcedure = adminMutation
  .input(z.object({ email: z.string().email("Invalid email format") }))
  .mutation(async ({ input, ctx }) => {
    if (!ctx.tenantId || !ctx.clerkOrgId || !ctx.clerkUserId) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Tenant context required",
      });
    }

    const { data: invitations } =
      await clerkClient.organizations.getOrganizationInvitationList({
        organizationId: ctx.clerkOrgId,
        status: ["pending"],
      });
    const existing = invitations.find(
      (inv) => inv.emailAddress === input.email,
    );

    if (!existing) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "No pending invitation found for this email.",
      });
    }

    if (
      ctx.user!.role === ROLES.manager &&
      (invitationAppRole(existing.publicMetadata) !== ROLES.user ||
        invitationLocationId(existing.publicMetadata) !== ctx.userLocationId)
    ) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "You can only manage invitations for users at your own location",
      });
    }

    await clerkClient.organizations.revokeOrganizationInvitation({
      organizationId: ctx.clerkOrgId,
      invitationId: existing.id,
      requestingUserId: ctx.clerkUserId,
    });

    const invitation =
      await clerkClient.organizations.createOrganizationInvitation({
        organizationId: ctx.clerkOrgId,
        inviterUserId: ctx.clerkUserId,
        emailAddress: input.email,
        role: existing.role,
        // Carry the original invite's location_id forward — see invite.ts.
        publicMetadata: existing.publicMetadata,
        // See invite.ts — without this the link 404s against Clerk's hosted
        // Account Portal instead of routing through our own /sign-up page.
        redirectUrl: `${process.env.CLERK_APP_URL || "http://localhost:3001"}/sign-up`,
      });

    return {
      status: "success",
      message: "Invitation resent.",
      invitationId: invitation.id,
    };
  });
