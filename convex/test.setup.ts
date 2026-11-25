/// <reference types="vite/client" />
// Lazily-loaded function modules for convex-test (only modules a test calls
// are imported). Files with two dots, like this one, are not deployed.
export const modules = import.meta.glob("./**/*.*s");
