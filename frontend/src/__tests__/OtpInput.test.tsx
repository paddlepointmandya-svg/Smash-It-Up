import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OtpInput } from "../design-system/OtpInput";

function Harness({ onComplete }: { onComplete: (code: string) => void }) {
  const [value, setValue] = useState("");
  return <OtpInput value={value} onChange={setValue} onComplete={onComplete} />;
}

function boxes(): HTMLInputElement[] {
  return screen.getAllByRole("textbox", { name: /digit \d of 6/i }) as HTMLInputElement[];
}

describe("OtpInput", () => {
  it("fills every box from a pasted code and submits it", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await user.click(boxes()[0]!);
    await user.paste("482913");
    expect(boxes().map((b) => b.value)).toEqual(["4", "8", "2", "9", "1", "3"]);
    expect(onComplete).toHaveBeenCalledWith("482913");
  });

  it("ignores spaces and dashes in a pasted SMS", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await user.click(boxes()[2]!);
    await user.paste("Your code: 482-913");
    expect(boxes().map((b) => b.value).join("")).toBe("482913");
    expect(onComplete).toHaveBeenCalledWith("482913");
  });

  it("accepts one-time-code autofill into the first box", () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const first = boxes()[0]!;
    expect(first).toHaveAttribute("autocomplete", "one-time-code");
    fireEvent.change(first, { target: { value: "654321" } });
    expect(boxes().map((b) => b.value).join("")).toBe("654321");
    expect(onComplete).toHaveBeenCalledWith("654321");
  });

  it("moves focus forward while typing and back on backspace", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await user.click(boxes()[0]!);
    await user.keyboard("12");
    expect(boxes()[2]).toHaveFocus();
    await user.keyboard("{Backspace}");
    expect(boxes()[1]).toHaveFocus();
    expect(boxes().map((b) => b.value).join("")).toBe("1");
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("rejects letters", async () => {
    const user = userEvent.setup();
    render(<Harness onComplete={vi.fn()} />);
    await user.click(boxes()[0]!);
    await user.keyboard("a");
    expect(boxes()[0]!.value).toBe("");
  });
});
