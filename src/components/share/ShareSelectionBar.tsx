import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

interface ShareSelectionBarProps {
  selectedCount: number;
  totalCount: number;
  onSelectAll: () => void;
  onDeselectAll: () => void;
}

export const ShareSelectionBar: React.FC<ShareSelectionBarProps> = ({
  selectedCount,
  totalCount,
  onSelectAll,
  onDeselectAll,
}) => {
  const { t } = useTranslation();

  if (totalCount === 0) return null;

  const allSelected = selectedCount >= totalCount;
  const someSelected = selectedCount > 0 && !allSelected;

  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-1.5 text-xs">
      <label className="inline-flex items-center gap-2 cursor-pointer select-none">
        <Checkbox
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={() => {
            if (allSelected) onDeselectAll();
            else onSelectAll();
          }}
        />
        <span className="font-medium text-foreground">
          {t("share.selectionBarSummary", {
            selected: selectedCount,
            total: totalCount,
          })}
        </span>
      </label>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          disabled={allSelected}
          onClick={onSelectAll}
        >
          {t("share.selectAll")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          disabled={selectedCount === 0}
          onClick={onDeselectAll}
        >
          {t("share.deselectAll")}
        </Button>
      </div>
    </div>
  );
};
