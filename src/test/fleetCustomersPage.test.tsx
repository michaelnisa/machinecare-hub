import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseAuth = vi.fn();

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => mockUseAuth(),
}));

import FleetCustomers from "@/pages/fleet/FleetCustomers";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe("FleetCustomers page render & pagination regression test", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders Logistixware customers table and pagination bar without crashing", () => {
    mockUseAuth.mockReturnValue({
      organisation: {
        id: "df6b0c4b-e56b-4694-838a-0381eb480043",
        name: "LOGISTIXWARE TANZANIA LIMITED",
      },
    });

    render(<FleetCustomers />);

    expect(
      screen.getByText(/Customers & Commercial Client Directory/i)
    ).toBeInTheDocument();
    expect(screen.getByText("BONITE BOTTLERS")).toBeInTheDocument();
    expect(screen.getByText("COCACOLA KWANZA")).toBeInTheDocument();
    expect(screen.getByText(/Showing/i)).toBeInTheDocument();
  });

  it("renders empty state cleanly for non-Logistixware accounts and lets users register a customer", () => {
    mockUseAuth.mockReturnValue({
      organisation: {
        id: "org-new-123",
        name: "Acme Transport Ltd",
      },
    });

    render(<FleetCustomers />);

    expect(screen.getByText(/No matching customers found/i)).toBeInTheDocument();

    // Open Create Customer modal
    const createButtons = screen.getAllByRole("button", { name: /Create Customer/i });
    fireEvent.click(createButtons[0]);

    expect(screen.getByText(/Register New Customer/i)).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText(/BONITE BOTTLERS/i);
    fireEvent.change(nameInput, { target: { value: "RWANDA CEMENT LTD" } });

    const tinInput = screen.getByPlaceholderText(/123-456-789/i);
    fireEvent.change(tinInput, { target: { value: "105-772-991" } });

    const registerBtn = screen.getByRole("button", { name: /Register Customer/i });
    fireEvent.click(registerBtn);

    expect(screen.getByText("RWANDA CEMENT LTD")).toBeInTheDocument();
    expect(screen.getByText("105-772-991")).toBeInTheDocument();
  });
});
