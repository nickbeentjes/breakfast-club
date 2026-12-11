import type { ObjectId } from "mongodb";

export type SensitivityLevel = "public" | "professional" | "personal" | "private";

export type IdentitySection = "persona" | "skills" | "projects" | "values";

/**
 * MongoDB document shape for one identity section.
 *
 * Each section of the identity file is stored as its own document in the
 * "identity" collection. `doc_type` is used as a pre-filter in $vectorSearch so
 * that other document types could share the collection without being returned.
 */
export interface IdentityDocument {
  _id?: ObjectId;
  doc_type: "identity";
  section: IdentitySection;
  sensitivity: SensitivityLevel;
  schema_version: string;
  content: Record<string, unknown>;
  embedding: number[];
  embedding_model: string;
  updated_at: Date;
}

/**
 * Shape of an identity file. Mirrors src/schema/identity.schema.json, which is
 * the authoritative definition (the scripts validate against the JSON Schema).
 */
export interface IdentitySchema {
  schema_version: string;
  identity_created: string;
  source: string;
  persona: PersonaSection;
  skills: SkillsSection;
  projects: ProjectsSection;
  values: ValuesSection;
}

export interface PersonaSection {
  _sensitivity: SensitivityLevel;
  name: string;
  location?: string;
  input_method?: string;
  communication_style: {
    primary: string;
    input_method?: string;
    preferences?: string[];
    dislikes?: string[];
    [key: string]: unknown;
  };
  working_style: {
    approach: string;
    tools?: string;
    methodology?: string;
    autonomy?: string;
    strengths?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface DomainEntry {
  depth: "beginner" | "intermediate" | "intermediate-advanced" | "advanced" | "expert";
  details: string;
}

export interface SkillsSection {
  _sensitivity: SensitivityLevel;
  primary_stack: Record<string, unknown>;
  domain_expertise: Record<string, DomainEntry>;
  [key: string]: unknown;
}

export interface ProjectEntry {
  name: string;
  type: string;
  status: string;
  description: string;
  stack?: string[];
  domain?: string;
  location?: string;
  [key: string]: unknown;
}

export interface ProjectsSection {
  _sensitivity: SensitivityLevel;
  active: ProjectEntry[];
  completed?: Record<string, unknown>[];
  [key: string]: unknown;
}

export interface ValuesSection {
  _sensitivity: SensitivityLevel;
  professional: string[];
  technical_opinions?: string[];
  [key: string]: unknown;
}
