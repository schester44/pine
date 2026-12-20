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
import type { Role } from "@/lib/auth/roles";

interface EditUserModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: { role: Role }) => Promise<void>;
  user: {
    id: string;
    name: string;
    role: string;
  } | null;
}

export function EditUserModal({
  open,
  onOpenChange,
  onSubmit,
  user,
}: EditUserModalProps) {
  const [selectedRole, setSelectedRole] = useState<Role>("member");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      setSelectedRole(user.role as Role);
    }
  }, [user]);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      await onSubmit({ role: selectedRole });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Change role</DialogTitle>
          <DialogDescription>
            Choose what {user?.name} can do in this household.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label>Role</Label>
            <RolePicker value={selectedRole} onChange={setSelectedRole} />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={isSubmitting || selectedRole === user?.role}>
            {isSubmitting ? "Saving…" : "Save role"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
