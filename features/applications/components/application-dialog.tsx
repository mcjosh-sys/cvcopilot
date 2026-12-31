"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { MAX_JOB_DESCRIPTION_LENGTH } from "@/features/ai/input-limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import {
  createApplication,
  getApplication,
  updateApplication,
  type ApplicationDetails,
} from "../actions/applications.actions";
import {
  applicationSchema,
  MAX_NOTES_LENGTH,
  type ApplicationInput,
} from "../application-fields";
import { StatusSelect } from "./status-select";

type FormInput = ApplicationInput;
type FormOutput = z.output<typeof applicationSchema>;

export type ResumeOption = { id: string; title: string };

const EMPTY: FormInput = {
  company: "",
  role: "",
  url: "",
  jobDescription: "",
  status: "SAVED",
  deadline: "",
  notes: "",
  resumeId: "",
};

function fromDetails(details: ApplicationDetails): FormInput {
  return {
    company: details.company,
    role: details.role,
    url: details.url ?? "",
    jobDescription: details.jobDescription,
    status: details.status,
    deadline: details.deadline ?? "",
    notes: details.notes,
    // A job whose resume was deleted has to choose another before it saves.
    resumeId: details.resume?.id ?? "",
  };
}

const count = (n: number) => n.toLocaleString("en");

/**
 * Adds a job to the board, or edits one (`editId`). Editing loads the
 * application first, since the board doesn't carry job descriptions.
 */
export function ApplicationDialog({
  open,
  onOpenChange,
  editId,
  resumes,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editId: string | null;
  resumes: ResumeOption[];
  onSaved: (details: ApplicationDetails, isNew: boolean) => void;
}) {
  const isEdit = editId !== null;
  // The job whose details are in the form. Until it matches `editId`, the
  // form shows a loading state.
  const [loaded, setLoaded] = useState<{ id: string; resume: ResumeOption | null } | null>(null);
  const loading = open && isEdit && loaded?.id !== editId;
  const linkedResume = isEdit && loaded?.id === editId ? loaded.resume : null;
  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(applicationSchema),
    defaultValues: EMPTY,
  });
  const { isSubmitting, errors } = form.formState;

  const closeDialog = () => {
    setLoaded(null);
    onOpenChange(false);
  };
  // Not a dependency below: a new callback from the parent mustn't reload the form.
  const closeFromEffect = useEffectEvent(closeDialog);
  // Read when the dialog opens: a fresh resume list mustn't reset what's typed.
  const newestResume = useEffectEvent(() => resumes[0]?.id ?? "");

  useEffect(() => {
    if (!open) return;
    if (!editId) {
      // A new job starts with the most recently edited resume.
      form.reset({ ...EMPTY, resumeId: newestResume() });
      return;
    }
    let cancelled = false;
    getApplication(editId)
      .then((details) => {
        if (cancelled) return;
        if (!details) {
          toast.error("That job isn't on your board any more.");
          closeFromEffect();
          return;
        }
        form.reset(fromDetails(details));
        setLoaded({ id: editId, resume: details.resume });
      })
      .catch(() => {
        if (cancelled) return;
        toast.error("Couldn't open this job. Check your connection and try again.");
        closeFromEffect();
      });
    return () => {
      cancelled = true;
    };
  }, [open, editId, form]);

  // The linked resume, even if the page's list predates it.
  const resumeOptions =
    linkedResume && !resumes.some((r) => r.id === linkedResume.id)
      ? [linkedResume, ...resumes]
      : resumes;

  const onSubmit = async (values: FormOutput) => {
    try {
      const result = isEdit
        ? await updateApplication(editId, values)
        : await createApplication(values);
      if (!result.ok) {
        form.setError("root", { message: result.error });
        return;
      }
      onSaved(result.data, !isEdit);
      toast.success(isEdit ? "Changes saved" : "Job added to your board");
      closeDialog();
    } catch {
      form.setError("root", {
        message: "Couldn't save. Check your connection and try again.",
      });
    }
  };

  const jobDescription = useWatch({ control: form.control, name: "jobDescription" }) ?? "";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !isSubmitting && closeDialog()}>
      <DialogContent
        showCloseButton={!isSubmitting}
        onInteractOutside={(e) => e.preventDefault()}
        className="flex max-h-[92dvh] flex-col gap-0 p-0 sm:max-w-xl"
      >
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle className="text-xl">{isEdit ? "Edit job" : "Add a job"}</DialogTitle>
          <DialogDescription>
            Only the job title and company are needed. Add the rest as you go.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex min-h-0 flex-1 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              {loading ? (
                <div className="space-y-5" aria-busy="true" aria-label="Loading the job">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Skeleton className="h-14" />
                    <Skeleton className="h-14" />
                  </div>
                  <Skeleton className="h-14" />
                  <Skeleton className="h-36" />
                </div>
              ) : (
                <fieldset disabled={isSubmitting} className="space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <FormField
                      control={form.control}
                      name="role"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Job title</FormLabel>
                          <FormControl>
                            <Input {...field} autoComplete="off" placeholder="Frontend Engineer" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="company"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Company</FormLabel>
                          <FormControl>
                            <Input {...field} autoComplete="organization" placeholder="Paylane" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className="grid gap-5 sm:grid-cols-2">
                    <FormField
                      control={form.control}
                      name="status"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Status</FormLabel>
                          <FormControl>
                            <StatusSelect
                              value={field.value ?? "SAVED"}
                              onChange={field.onChange}
                              className="w-full"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="deadline"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Deadline <span className="font-normal text-muted-foreground">(optional)</span>
                          </FormLabel>
                          <FormControl>
                            <Input {...field} value={field.value ?? ""} type="date" />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={form.control}
                    name="url"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          Link to the posting <span className="font-normal text-muted-foreground">(optional)</span>
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            value={field.value ?? ""}
                            type="url"
                            inputMode="url"
                            autoComplete="off"
                            placeholder="https://"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="resumeId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Resume for this job</FormLabel>
                        {resumeOptions.length > 0 ? (
                          <Select value={field.value || undefined} onValueChange={field.onChange}>
                            <FormControl>
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Choose a resume" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {resumeOptions.map((resume) => (
                                <SelectItem key={resume.id} value={resume.id}>
                                  {resume.title}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <p className="text-sm">
                            Every job needs the resume you&apos;re applying with, and you don&apos;t
                            have one yet.{" "}
                            <Link
                              href="/resumes"
                              className="font-medium text-mark underline-offset-4 hover:underline"
                            >
                              Make a resume first
                            </Link>
                            .
                          </p>
                        )}
                        <FormDescription>
                          Its cover letter uses this resume&apos;s look. With a job description, the
                          card shows how well the resume matches it.
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="jobDescription"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          Job description <span className="font-normal text-muted-foreground">(optional)</span>
                        </FormLabel>
                        <FormControl>
                          <Textarea
                            {...field}
                            value={field.value ?? ""}
                            rows={6}
                            placeholder="Paste the job posting"
                            className="max-h-72 text-sm"
                          />
                        </FormControl>
                        {jobDescription.length > 0 && !errors.jobDescription && (
                          <FormDescription className="tabular-nums">
                            {count(jobDescription.length)} of {count(MAX_JOB_DESCRIPTION_LENGTH)} characters
                          </FormDescription>
                        )}
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="notes"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          Notes <span className="font-normal text-muted-foreground">(optional)</span>
                        </FormLabel>
                        <FormControl>
                          <Textarea
                            {...field}
                            value={field.value ?? ""}
                            rows={3}
                            maxLength={MAX_NOTES_LENGTH}
                            placeholder="Who you spoke to, salary range, when to follow up"
                            className="text-sm"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </fieldset>
              )}
            </div>

            <div className="flex flex-col gap-3 border-t px-6 py-4">
              {errors.root?.message && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.root.message}
                </p>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={closeDialog}
                >
                  Cancel
                </Button>
                {/* Not LoadingButton: its check mark after loading would also show when the save failed. */}
                <Button type="submit" disabled={isSubmitting || loading || resumeOptions.length === 0}>
                  {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
                  {isSubmitting ? "Saving…" : isEdit ? "Save changes" : "Add job"}
                </Button>
              </div>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
