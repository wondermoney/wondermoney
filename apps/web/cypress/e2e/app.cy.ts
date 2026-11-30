describe("App entry", () => {
  it("redirects anonymous users to the localized login page", () => {
    cy.visit("/");

    cy.url().should("include", "/en/auth/login");
    cy.contains("h1", "Welcome back").should("be.visible");
    cy.get('form input[type="email"]').should("be.visible");
    // Email first; the password has its own step (#810).
    cy.get('form input[type="password"]').should("not.exist");
    cy.contains("form button", "Continue").should("be.visible");

    // Enter moves to the password step, with focus on the password and the address beside it.
    cy.get('form input[type="email"]').type("someone@example.com{enter}");
    cy.get('form input[type="password"]').should("be.visible").and("be.focused");
    cy.contains("form", "someone@example.com").should("be.visible");
    cy.contains("form button", "Use a different email").click();
    cy.get('form input[type="password"]').should("not.exist");
  });
});
