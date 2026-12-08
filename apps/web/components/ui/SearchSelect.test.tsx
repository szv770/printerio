// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SearchSelect } from "./SearchSelect";
import { paperSizeById, paperSizeMatches } from "@/lib/paper-catalog";

const options = (["letter", "tabloid"] as const).map((id) => ({ value: id, label: paperSizeById(id)!.label, detail: paperSizeById(id)!.detail }));

function setup() {
  const onChange = vi.fn();
  render(
    <SearchSelect
      name="paperSize"
      label="Paper size"
      value="letter"
      options={options}
      onChange={onChange}
      matches={(q, o) => paperSizeMatches(q, paperSizeById(o.value)!)}
      emptyText="No paper size matches"
    />,
  );
  return onChange;
}

afterEach(cleanup);

describe("SearchSelect (paper size)", () => {
  it("is closed at first and shows the chosen size", () => {
    setup();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("button").textContent).toContain("Letter");
  });

  it("typing 'ledger' leaves only Tabloid / Ledger, and Enter picks it", () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole("button"));
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "ledger" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Tabloid / Ledger")]);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("tabloid");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("says so when nothing matches, and Escape closes without a change", () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole("button"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "a4" } });
    expect(screen.getByRole("listbox").textContent).toContain("No paper size matches");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
