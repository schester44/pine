import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { AddTeamMember } from "@/components/add-team-member-modal";
import { DeleteTeamMember } from "@/components/delete-team-member-modal";
import { EditUserModal } from "@/components/edit-user-modal";
import { DataPanel, DataPanelHeader } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  Clock,
  Edit,
  Mail,
  MailPlus,
  MoreHorizontal,
  Plus,
  ShieldCheck,
  Trash2,
  User,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useState } from "react";
import { getTeamMembers } from "@/entities/settings/team-members/actions/get-team-members-action";
import { deleteUserAction } from "@/entities/settings/team-members/actions/delete-team-members-action";
import { inviteTeamMembersAction } from "@/entities/settings/team-members/actions/invite-team-members-action";
import { updateUserAction } from "@/entities/settings/team-members/actions/update-user-action";
import { getPendingInvitations } from "@/entities/settings/team-members/actions/get-pending-invitations-action";
import { cancelInvitationAction } from "@/entities/settings/team-members/actions/cancel-invitation-action";
import type { Role } from "@/lib/auth/roles";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { formatDate } from "@/lib/formatting";
import { title } from "@/lib/meta";
import { cn } from "@/lib/utils";
import { DeleteHouseholdPanel } from "@/components/settings/delete-household-panel";

const authedRoute = getRouteApi("/_authed");

export const Route = createFileRoute("/_authed/settings/team")({
  component: TeamPage,
  head: () => ({ meta: [{ title: title("Settings") }] }),
  loader: async () => {
    const [teamMembers, pendingInvitations] = await Promise.all([
      getTeamMembers(),
      getPendingInvitations(),
    ]);

    return { teamMembers, pendingInvitations };
  },
});

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
}

function expiresIn(expiresAt: Date) {
  const days = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return "Expired";
  return days === 1 ? "Expires in 1 day" : `Expires in ${days} days`;
}

function RolePill({ role }: { role: string }) {
  const admin = role === "admin" || role === "owner";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold capitalize",
        admin ? "bg-brand-soft text-brand-soft-ink" : "bg-surface-2 text-ink-2",
      )}
    >
      {admin ? <ShieldCheck className="size-3.5" /> : <User className="size-3.5" />}
      {role}
    </span>
  );
}

function TeamPage() {
  const data = Route.useLoaderData();
  const { budgets } = authedRoute.useLoaderData();
  const router = useRouter();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [userToDelete, setUserToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [editUserOpen, setEditUserOpen] = useState(false);
  const [userToEdit, setUserToEdit] = useState<{ id: string; name: string; role: string } | null>(null);
  const [cancellingInvitationId, setCancellingInvitationId] = useState<string | null>(null);

  const members = data.teamMembers.items;
  const invitations = data.pendingInvitations;

  const handleAddMembers = async (emails: string[], role: Role) => {
    try {
      await inviteTeamMembersAction({ data: { emails, role } });
      toast.success(`Invites sent to ${emails.length} ${emails.length === 1 ? "person" : "people"}`);
      await router.invalidate();
    } catch (error) {
      toast.error(`Failed to send invites. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setAddMemberOpen(false);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setIsDeleting(true);
    try {
      await deleteUserAction({ data: { userId } });
      toast.success("Member removed");
      await router.invalidate();
      setDeleteDialogOpen(false);
      setUserToDelete(null);
    } catch (error) {
      toast.error(`Failed to remove member. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleEditUser = async (editData: { role: Role }) => {
    if (!userToEdit) return;
    try {
      await updateUserAction({ data: { userId: userToEdit.id, role: editData.role } });
      toast.success("Role updated");
      await router.invalidate();
      setEditUserOpen(false);
      setUserToEdit(null);
    } catch (error) {
      toast.error(`Failed to update role. ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleCancelInvitation = async (invitationId: string) => {
    setCancellingInvitationId(invitationId);
    try {
      await cancelInvitationAction({ data: { invitationId } });
      toast.success("Invitation cancelled");
      await router.invalidate();
    } catch (error) {
      toast.error(`Failed to cancel invitation. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCancellingInvitationId(null);
    }
  };

  const addButton = (
    <Button size="sm" className="rounded-full" onClick={() => setAddMemberOpen(true)}>
      <Plus className="size-4" />
      Invite member
    </Button>
  );

  return (
    <div className="space-y-4">
      <SummaryStrip
        items={[
          { label: "Members", value: members.length, icon: <Users /> },
          { label: "Budgets", value: budgets.length, icon: <Wallet /> },
          { label: "Pending invites", value: invitations.length, icon: <MailPlus /> },
        ]}
      />

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Members" icon={<Users />} actions={addButton} />
        <div className="grid grid-cols-[minmax(0,1fr)_9rem_6rem_2.5rem] items-center gap-x-4 border-b border-line bg-surface-2 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3 max-md:hidden">
          <span>Member</span>
          <span>Budget</span>
          <span>Role</span>
          <span />
        </div>
        {members.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-ink-3">No members yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {members.map((member) => {
              const isCurrentUser = member.id === data.teamMembers.currentUserId;
              const role = member.members[0]?.role ?? "member";
              const joined = member.members[0]?.createdAt;
              const owned = budgets.filter((b) => b.owner.id === member.id);
              return (
                <li
                  key={member.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_9rem_6rem_2.5rem]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar size="lg">
                      <AvatarImage src={member.image || undefined} alt={member.name} />
                      <AvatarFallback className="bg-brand-soft text-[13px] font-semibold text-brand-soft-ink">
                        {initials(member.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[14px] font-semibold">
                        <span className="truncate">{member.name}</span>
                        {isCurrentUser && (
                          <span className="rounded-full border border-line px-1.5 text-[11px] font-medium text-ink-3">
                            You
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[13px] text-ink-3">
                        {member.email}
                        {joined && <span> · Joined {formatDate(joined)}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 text-[13px] max-md:hidden">
                    {owned.length === 0 ? (
                      <span className="text-ink-3">No budget</span>
                    ) : (
                      owned.map((b) => (
                        <Link
                          key={b.id}
                          to="/b/$budgetId/overview"
                          params={{ budgetId: b.id }}
                          className="block truncate font-medium text-ink-2 hover:text-brand-strong hover:underline"
                        >
                          {b.name}
                        </Link>
                      ))
                    )}
                  </div>
                  <div className="max-md:hidden">
                    <RolePill role={role} />
                  </div>
                  <div className="flex justify-end">
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" className="rounded-full text-ink-3">
                            <span className="sr-only">Open menu</span>
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => {
                              setUserToEdit({ id: member.id, name: member.name, role });
                              setEditUserOpen(true);
                            }}
                          >
                            <Edit /> Change role
                          </DropdownMenuItem>
                          {!isCurrentUser && (
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => {
                                setUserToDelete({ id: member.id, name: member.name });
                                setDeleteDialogOpen(true);
                              }}
                            >
                              <Trash2 /> Remove from household
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </DataPanel>

      <DataPanel className="overflow-hidden">
        <DataPanelHeader title="Pending invitations" icon={<Mail />} />
        {invitations.length === 0 ? (
          <div className="flex items-center gap-3 px-4 py-4 text-[13px] text-ink-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2">
              <MailPlus className="size-4" />
            </span>
            <span>
              No invitations waiting. Invite your partner so they can keep their own budget and see yours.
            </span>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center gap-3 px-4 py-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed border-line text-ink-3">
                  <Mail className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{invitation.email}</div>
                  <div className="truncate text-[13px] text-ink-3">Invited by {invitation.user.name}</div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2.5 py-0.5 text-[12px] font-medium text-ink-2 max-sm:hidden">
                  <Clock className="size-3.5" />
                  {expiresIn(invitation.expiresAt)}
                </span>
                <RolePill role={invitation.role ?? "member"} />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full text-ink-3 hover:text-neg"
                  title="Cancel invitation"
                  onClick={() => handleCancelInvitation(invitation.id)}
                  disabled={cancellingInvitationId === invitation.id}
                >
                  <span className="sr-only">Cancel invitation</span>
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DataPanel>

      <DeleteHouseholdPanel />

      <DeleteTeamMember
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={() => userToDelete && handleDeleteUser(userToDelete.id)}
        userToDelete={userToDelete}
        isDeleting={isDeleting}
      />

      <AddTeamMember open={addMemberOpen} onOpenChange={setAddMemberOpen} onSubmit={handleAddMembers} />

      <EditUserModal open={editUserOpen} onOpenChange={setEditUserOpen} onSubmit={handleEditUser} user={userToEdit} />
    </div>
  );
}

export function SummaryStrip({
  items,
}: {
  items: Array<{ label: string; value: React.ReactNode; icon: React.ReactNode }>;
}) {
  return (
    <DataPanel className="grid divide-line max-sm:divide-y sm:grid-cols-3 sm:divide-x">
      {items.map((item) => (
        <div key={item.label} className="flex items-center gap-3 px-4 py-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-3 [&>svg]:size-4">
            {item.icon}
          </span>
          <div>
            <div className="text-[12px] font-medium text-ink-3">{item.label}</div>
            <div className="text-[20px] font-semibold leading-tight tabular-nums">{item.value}</div>
          </div>
        </div>
      ))}
    </DataPanel>
  );
}
