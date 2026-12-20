import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RolePicker } from "@/components/settings/role-picker";
import { MultiEmailInput } from "./multi-email-input";
import type { Role } from "@/lib/auth/roles";

interface AddTeamMemberProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (emails: string[], role: Role) => void;
}

export function AddTeamMember({
  open,
  onOpenChange,
  onSubmit,
}: AddTeamMemberProps) {
  const [emails, setEmails] = useState<string[]>([]);
  const [selectedRole, setSelectedRole] = useState<Role>("member");

  const resetForm = () => {
    setEmails([]);
    setSelectedRole("member");
  };

  useEffect(() => {
    if (!open) resetForm();
  }, [open]);

  const handleSubmit = () => {
    onSubmit(emails, selectedRole);
  };

  const handleCancel = () => {
    resetForm();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Invite to household</DialogTitle>
          <DialogDescription>
            They'll get an email invitation and can set up their own budget.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="emails">Email addresses</Label>
            <MultiEmailInput
              onEmailsChange={setEmails}
              placeholder="Enter email addresses separated by commas"
            />
          </div>

          <div className="space-y-2">
            <Label>Role</Label>
            <RolePicker value={selectedRole} onChange={setSelectedRole} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>
            Cancel
          </Button>
          <Button
            disabled={emails.length === 0 || !selectedRole}
            onClick={handleSubmit}
          >
            {emails.length > 1 ? "Send invites" : "Send invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
