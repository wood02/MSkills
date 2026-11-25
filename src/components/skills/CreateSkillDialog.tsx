import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ImeSafeInput } from "@/components/ui/ime-safe-input";

export const CreateSkillDialog: React.FC<{
  isCreating: boolean;
  onCreate: (directory: string, description: string) => void;
  onClose: () => void;
}> = ({ isCreating, onCreate, onClose }) => {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const valid = /^[a-z0-9-]{1,64}$/.test(name);

  return (
    <Dialog open onOpenChange={(open) => !open && !isCreating && onClose()}>
      <DialogContent className="max-w-md" zIndex="alert">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && !isCreating) onCreate(name, description);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("skills.create.title")}</DialogTitle>
            <DialogDescription>
              {t("skills.create.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-4">
            <label className="block space-y-1 text-sm">
              <span>{t("skills.create.name")}</span>
              <Input
                autoFocus
                value={name}
                placeholder="my-skill"
                onChange={(event) => setName(event.target.value)}
              />
              <span className="block text-xs text-muted-foreground">
                {t("skills.create.nameHint")}
              </span>
            </label>
            <label className="block space-y-1 text-sm">
              <span>{t("skills.create.summary")}</span>
              <ImeSafeInput
                value={description}
                onValueChange={setDescription}
              />
            </label>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isCreating}
              onClick={onClose}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || isCreating}>
              {t("skills.create.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
