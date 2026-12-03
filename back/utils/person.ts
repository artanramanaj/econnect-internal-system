import type { Prisma } from "../generated/prisma/client.js";

/** What a person's displayed name is made of. */
export const personSelect = {
  username: true,
  employee: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.UserSelect;

export type PersonRow = Prisma.UserGetPayload<{ select: typeof personSelect }>;

/** The person's name when the account has an employee, else the username. */
export function personName(user: PersonRow): string {
  return user.employee ? `${user.employee.firstName} ${user.employee.lastName}`.trim() : user.username;
}
