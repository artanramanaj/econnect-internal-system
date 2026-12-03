import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { PermissionScope } from "../generated/prisma/enums.js";

/**
 * The accounts that hold any of these permissions, at either scope, and can
 * sign in: who may run a project, who can approve a quote, who is told about
 * an event.
 */
export function holdersWhere(codes: readonly string[]) {
  return {
    status: "ACTIVE",
    roles: {
      some: { role: { permissions: { some: { permission: { code: { in: [...codes] } } } } } },
    },
  } satisfies Prisma.UserWhereInput;
}

export interface EffectivePermission {
  code: string;
  scope: PermissionScope;
}

/**
 * Resolve a user's effective permissions by walking
 * UserRole -> RolePermission -> Permission.
 *
 * When two roles grant the same permission at different scopes, ALL wins.
 */
export async function getEffectivePermissions(userId: number): Promise<EffectivePermission[]> {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { users: { some: { userId } } } },
    select: { scope: true, permission: { select: { code: true } } },
  });

  const merged = new Map<string, PermissionScope>();
  for (const row of rows) {
    if (merged.get(row.permission.code) === "ALL") continue;
    merged.set(row.permission.code, row.scope);
  }

  return [...merged].map(([code, scope]) => ({ code, scope }));
}

export async function hasPermission(
  userId: number,
  code: string,
  scope?: PermissionScope
): Promise<boolean> {
  const permissions = await getEffectivePermissions(userId);
  const found = permissions.find((p) => p.code === code);
  if (!found) return false;
  // A required scope of OWN is satisfied by ALL, but not the other way round.
  if (scope === "ALL") return found.scope === "ALL";
  return true;
}
