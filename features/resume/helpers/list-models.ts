import type { Prisma } from "@/lib/generated/prisma";
import type { ChildList } from "./child-rows";

/** The Prisma model behind each list. */
const LIST_MODELS = {
  links: "link",
  workExperiences: "workExperience",
  educations: "education",
  otherFields: "otherField",
  sections: "section",
  skills: "skill",
  projects: "project",
  certifications: "certification",
  awards: "award",
  languages: "language",
} as const satisfies Record<ChildList, keyof Prisma.TransactionClient>;

/** The two calls a rewrite or a copy makes, which every list's model has. */
type ListModel = {
  deleteMany(args: { where: { resumeId: string } }): Promise<unknown>;
  createMany(args: { data: Record<string, unknown>[] }): Promise<unknown>;
};

export function listModel(tx: Prisma.TransactionClient, list: ChildList): ListModel {
  return tx[LIST_MODELS[list]] as unknown as ListModel;
}
