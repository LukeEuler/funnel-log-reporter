import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute("open");
};
Element.prototype.scrollIntoView = vi.fn();

Element.prototype.scrollTo = vi.fn();
