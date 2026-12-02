import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExportNotes } from "./ExportNotes.tsx";
import type { LeftOut } from "./fit-content.ts";

const left: LeftOut = {
  lines: [{ roleId: "r1", role: "Analyst · Emedi", texts: ["Kept the wiki", "Ran standups"] }],
  roles: ["Intern · Contoso"], summary: true, items: 1, count: 5,
};

describe("the notes under a download", () => {
  it("say what the file leaves out, that the CV still has it, and list it on request", () => {
    render(<ExportNotes file={{ name: "a.pdf", pages: 2, fits: true, tightened: true, left }} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "this file leaves some things out (lines: 2, whole roles or projects: 1, part of the summary, other entries: 1). Nothing was deleted from your CV.");
    expect(screen.getByText("See what was left out")).toBeInTheDocument();
    expect(screen.getByText("Ran standups")).toBeInTheDocument();
    expect(screen.getByText("Intern · Contoso")).toBeInTheDocument();
    // Not also "no text was removed".
    expect(screen.queryByText(/No text was removed/)).toBeNull();
  });

  it("say only that spacing was tightened when nothing was left out", () => {
    render(<ExportNotes file={{ name: "a.pdf", pages: 2, fits: true, tightened: true, left: { lines: [], roles: [], summary: false, items: 0, count: 0 } }} />);
    expect(screen.getByRole("status")).toHaveTextContent("No text was removed");
  });

  it("say when a file is still too long, and nothing at all for a file that simply fits", () => {
    const { unmount } = render(<ExportNotes file={{ name: "a.pdf", pages: 3, fits: false, tightened: true }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Your CV is still 3 pages");
    unmount();
    const { container } = render(<ExportNotes file={{ name: "a.pdf", pages: 1, fits: true, tightened: false }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
