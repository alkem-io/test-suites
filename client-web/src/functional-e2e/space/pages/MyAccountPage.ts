import { Page, expect } from '@playwright/test';

export class MyAccountPage {
  constructor(
    private page: Page,
    private baseUrl: string = process.env.ALKEMIO_BASE_URL ||
      'http://localhost:3400'
  ) {}

  async goto() {
    await this.page.goto(`${this.baseUrl}/user/account`);
  }

  get hostedSpacesHeading() {
    // CRD nests "Create Space" / "Create New Space" inside the Hosted Spaces
    // section heading, which leaves the heading's computed accessible name
    // unreliable; assert the section via its stable label text instead.
    return this.page.getByText('Hosted Spaces').first();
  }

  get addSpaceButton() {
    // client-web#10437: the Hosted Spaces section (open by default) lists the
    // hosted Space cards plus a dashed "Create New Space" tile — a
    // `<button aria-label="Create new space">` (ContributorAccountView
    // InlineCreateCard). The former header "Create Space" button is gone.
    return this.page.getByRole('button', { name: 'Create new space', exact: true });
  }

  async openCreateSpaceDialog() {
    // The Account tab's Hosted Spaces section carries the "Create new space" tile again (client-web
    // e74c8b93a, 2026-12-07, ported the tab to Phoenix). The dashboard's "Create my own Space" entry this
    // walk used meanwhile is only a link to this tab for a user without a Space, so it opened no dialog on
    // a freshly seeded stack. Callers are already on the Account tab (`HomePage.navigateToMyAccount`).
    await this.addSpaceButton.click();
    await expect(
      this.page.getByRole('dialog', { name: 'Create new Space' })
    ).toBeVisible({ timeout: 15_000 });
  }

  async verifyHostedSpacesVisible() {
    await expect(this.hostedSpacesHeading).toBeVisible();
  }
}
