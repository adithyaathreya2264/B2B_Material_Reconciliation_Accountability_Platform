"use client";
import { MutationForm, type Field } from "./forms";
export const workshopFields: Field[] = [{ name: "name", label: "Workshop name", required: true, maxLength: 200 }, { name: "processingType", label: "Processing type", required: true, maxLength: 200 }, { name: "contactPerson", label: "Contact person", maxLength: 200 }, { name: "phone", label: "Phone", maxLength: 30 }, { name: "email", label: "Email", type: "email", maxLength: 254 }, { name: "gstin", label: "GSTIN", maxLength: 15 }, { name: "address", label: "Address", type: "textarea", maxLength: 1000 }, { name: "notes", label: "Internal notes", type: "textarea" }];
export const profileFields: Field[] = [{ name: "name", label: "Organization name", required: true, maxLength: 200 }, { name: "ownerName", label: "Owner name", required: true, maxLength: 200 }, { name: "gstin", label: "GSTIN", maxLength: 15 }, { name: "phone", label: "Phone", maxLength: 30 }, { name: "address", label: "Business address", type: "textarea", maxLength: 1000 }];
export function ProfileForm({ initial, onboarding = false }: { initial?: Record<string, unknown>; onboarding?: boolean }) {
  return <MutationForm url={onboarding ? "/api/v1/organizations" : "/api/v1/organizations/current"} method={onboarding ? "POST" : "PATCH"} fields={profileFields.map(f => ({ ...f, defaultValue: String(initial?.[f.name] ?? "") }))} label={onboarding ? "Create organization" : "Save organization"} navigate={onboarding ? "/dashboard" : undefined} className="form-grid" />;
}
export function WorkshopForm({ initial }: { initial?: Record<string, unknown> }) {
  return <MutationForm url={initial ? `/api/v1/workshops/${initial._id}` : "/api/v1/workshops"} method={initial ? "PATCH" : "POST"} fields={workshopFields.map(f => ({ ...f, defaultValue: String(initial?.[f.name] ?? "") }))} label={initial ? "Save workshop" : "Create workshop"} navigate="/workshops/:id" className="form-grid" />;
}
