// Projection definitions are embedded as constants: the Worker cannot read the
// filesystem at runtime. A projection decides which identity documents and
// fields may be placed in the model's system prompt.

export interface ProjectionDef {
  name: string;
  allowed_sections: string[];
  allowed_sensitivity: string[];
  field_allowlist?: Record<string, string[]>;
}

export interface IdentityDoc {
  section: string;
  sensitivity: string;
  content: Record<string, unknown>;
}

const PROJECTIONS: Record<string, ProjectionDef> = {
  public: {
    name: "public",
    allowed_sections: ["persona", "skills"],
    allowed_sensitivity: ["public"],
    field_allowlist: { persona: ["name"], skills: ["primary_stack"] },
  },
  professional: {
    name: "professional",
    allowed_sections: ["persona", "skills", "projects"],
    allowed_sensitivity: ["public", "professional"],
    field_allowlist: { persona: ["name", "working_style", "communication_style"] },
  },
};

/** Projections a token must never map to, whatever TOKEN_MAP says. */
export const FORBIDDEN_PROJECTIONS: readonly string[] = ["personal", "owner"];

/** Own-property lookup, so names like "constructor" or "__proto__" do not resolve. */
export function getProjection(name: string): ProjectionDef | undefined {
  return Object.hasOwn(PROJECTIONS, name) ? PROJECTIONS[name] : undefined;
}

export function applyProjectionFilter(
  docs: IdentityDoc[],
  projection: ProjectionDef | undefined
): IdentityDoc[] {
  if (!projection) return []; // fail closed
  return docs
    .filter((d) => projection.allowed_sections.includes(d.section))
    .filter((d) => projection.allowed_sensitivity.includes(d.sensitivity))
    .map((d) => {
      const allowlist = projection.field_allowlist?.[d.section];
      if (!allowlist) return d;
      return {
        ...d,
        content: Object.fromEntries(
          Object.entries(d.content).filter(([key]) => allowlist.includes(key))
        ),
      };
    });
}

/** Format filtered documents as text for the system prompt. */
export function formatIdentity(docs: IdentityDoc[]): string {
  if (docs.length === 0) {
    return "No identity data available for this projection scope.";
  }
  const parts: string[] = [];
  for (const doc of docs) {
    parts.push(`## ${doc.section}`);
    parts.push(JSON.stringify(doc.content, null, 2));
    parts.push("");
  }
  return parts.join("\n");
}
