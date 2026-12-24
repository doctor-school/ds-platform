/**
 * The Academy address of an organization's public page (032 EARS-15), one
 * builder for every link to it: the partners catalogue, the project card and
 * «Организации в проекте». A plain function outside any `"use client"` module,
 * so a server component can call it.
 */
export const partnerPath = (slug: string): string =>
  `/partners/${encodeURIComponent(slug)}`;
