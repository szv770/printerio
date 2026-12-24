"use client";

import { useActionState } from "react";
import { UserPlus } from "lucide-react";
import { Button, Input, Select, FieldLabel, FormError, FormSuccess, Card } from "@/components/ui";
import { ROLE_NAMES, type TeamRole } from "@/lib/platform/roles";
import { addTeamMemberAction, removeTeamMemberAction, type TeamActionState } from "./actions";

// A "use server" file may only export async functions, so this trivial seed
// value for useActionState lives here instead of alongside the action.
const initialState: TeamActionState = {};

export interface TeamPerson {
  userId: string;
  email: string;
  displayName: string | null;
  role: TeamRole;
}

export function TeamPanel({ currentUserId, people }: { currentUserId: string; people: TeamPerson[] }) {
  const [state, formAction, pending] = useActionState(addTeamMemberAction, initialState);

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="mb-3 flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-[var(--color-muted)]" />
          <h2 className="text-sm font-semibold">Add a person</h2>
        </div>
        <p className="mb-3 text-sm text-[var(--color-muted)]">
          They must have signed in to Printio once already. The first time they open the dashboard they set up a code on their phone.
        </p>
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" name="email" type="email" required placeholder="person@example.com" />
          </div>
          <div>
            <FieldLabel htmlFor="role">Role</FieldLabel>
            <Select id="role" name="role" defaultValue="developer">
              <option value="developer">Developer</option>
              <option value="secretary">Secretary</option>
              <option value="super_admin">Owner</option>
            </Select>
          </div>
          <Button type="submit" size="sm" pending={pending} pendingLabel="Adding...">
            Add
          </Button>
        </form>
        <div className="mt-2">
          <FormError message={state.error} />
          <FormSuccess message={state.success} />
        </div>
      </Card>

      <ul className="flex flex-col gap-2">
        {people.map((person) => (
          <PersonRow key={person.userId} person={person} isSelf={person.userId === currentUserId} />
        ))}
      </ul>
    </div>
  );
}

function PersonRow({ person, isSelf }: { person: TeamPerson; isSelf: boolean }) {
  const [state, formAction, pending] = useActionState(removeTeamMemberAction, initialState);

  return (
    <li className="rounded-lg border border-[var(--color-border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {person.displayName ?? person.email}
            {isSelf && <span className="ml-1.5 text-xs font-normal text-[var(--color-muted)]">(you)</span>}
          </p>
          <p className="break-all text-xs text-[var(--color-muted)]">
            {ROLE_NAMES[person.role]} - {person.email}
          </p>
        </div>
        <form action={formAction}>
          <input type="hidden" name="userId" value={person.userId} />
          <Button
            type="submit"
            size="sm"
            variant="outline-danger"
            disabled={isSelf}
            pending={pending}
            pendingLabel="Removing..."
            title={isSelf ? "You can't remove your own access." : undefined}
          >
            Remove
          </Button>
        </form>
      </div>
      <FormError message={state.error} />
      <FormSuccess message={state.success} />
    </li>
  );
}
