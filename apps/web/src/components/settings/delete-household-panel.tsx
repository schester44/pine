import { getRouteApi, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PermissionGate } from "@/components/permission-gate";
import { authClient } from "@/lib/auth-client";
import { toast } from "sonner";
import { AlertTriangle, Trash2 } from "lucide-react";
import { DataPanel, DataPanelHeader } from "@/components/ui/card";
import { useState } from "react";

const authedRoute = getRouteApi("/_authed");

/** Danger zone at the bottom of Settings: delete the whole household. Admins only. */
export function DeleteHouseholdPanel() {
  const { session } = authedRoute.useRouteContext();
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const orgName = session.organization?.name ?? "";

  const handleDeleteOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.organization || deleteConfirmName !== orgName) return;

    setIsDeleting(true);
    try {
      const deletedOrgId = session.organization.id;

      await authClient.organization.delete({
        organizationId: deletedOrgId,
      });

      // Better Auth sets activeOrganizationId to null on delete.
      // Switch to another org if one exists.
      const remainingOrgs = session.organizations.filter(
        (org) => org.id !== deletedOrgId,
      );

      const [nextOrg] = remainingOrgs;

      if (nextOrg) {
        await authClient.organization.setActive({
          organizationId: nextOrg.id,
        });
      }

      setDeleteOpen(false);
      setDeleteConfirmName("");
      router.invalidate();
    } catch (error) {
      toast.error(
        `Failed to delete organization. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <PermissionGate resource="organization" action="delete">
        <DataPanel className="border-neg/30">
          <DataPanelHeader title="Danger zone" icon={<AlertTriangle className="text-neg" />} />
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
            <div className="text-[13px]">
              <div className="font-semibold">Delete this household</div>
              <p className="text-ink-3">
                Permanently deletes <span className="font-semibold text-ink-2">{orgName}</span>, every budget in it and
                all of their data. This can't be undone.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 rounded-full border-neg/40 text-neg hover:bg-neg/10 hover:text-neg"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              Delete household
            </Button>
          </div>
        </DataPanel>
      </PermissionGate>

      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          setDeleteOpen(open);
          if (!open) setDeleteConfirmName("");
        }}
      >
        <DialogContent>
          <form onSubmit={handleDeleteOrg}>
            <DialogHeader>
              <DialogTitle>Delete household</DialogTitle>
              <DialogDescription>
                This action is permanent and cannot be undone. All data
                associated with{" "}
                <span className="font-semibold text-foreground">{orgName}</span>{" "}
                will be permanently deleted.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 py-4">
              <Label htmlFor="delete-confirm">
                Type <span className="font-semibold">{orgName}</span> to confirm
              </Label>
              <Input
                id="delete-confirm"
                placeholder={orgName}
                value={deleteConfirmName}
                onChange={(e) => setDeleteConfirmName(e.target.value)}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={deleteConfirmName !== orgName || isDeleting}
              >
                {isDeleting ? "Deleting…" : "Delete household"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
