describe("App entry", () => {
  it("redirects anonymous users to the localized login page", () => {
    cy.visit("/");

    cy.url().should("include", "/en/auth/login");
    cy.contains("h1", "Welcome back").should("be.visible");
    cy.get('form input[type="email"]').should("be.visible");
    // Email first; the password has its own step (#810).
    cy.get('form input[type="password"]').should("not.exist");
    cy.contains("form button", "Continue").should("be.visible");
  });
});
