"use client";

import { useEffect, useState } from "react";
import { Button, Dialog, TextField } from "@/components/ui";

interface TextPromptDialogProps {
  isOpen: boolean;
  title: string;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  allowEmpty?: boolean;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

export default function TextPromptDialog({
  isOpen,
  title,
  label,
  placeholder,
  initialValue = "",
  confirmLabel = "Save",
  cancelLabel = "Cancel",
  allowEmpty = false,
  onConfirm,
  onCancel,
}: TextPromptDialogProps) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => setValue(initialValue));
    }
  }, [isOpen, initialValue]);

  const canConfirm = allowEmpty || Boolean(value.trim());

  return (
    <Dialog isOpen={isOpen} onClose={onCancel} title={title}>
      <TextField
        label={label}
        aria-label={label ? undefined : title}
        placeholder={placeholder}
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canConfirm) onConfirm(value.trim());
          }
        }}
        className="mb-6"
      />
      <div className="flex gap-3">
        <Button variant="secondary" className="flex-1" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={!canConfirm}
          onClick={() => onConfirm(value.trim())}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
