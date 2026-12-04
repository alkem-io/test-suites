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
    // PHOENIX (client gap): the phoenix client's Account tab still reads the legacy account fields
    // (authorization.myPrivileges, license.availableEntitlements) that Phoenix does not serve, so Hosted Spaces
    // shows "Not available" and has no "Create new space" tile. The same dialog opens from the dashboard's
    // "Create my own Space" entry, which is what this walk uses until the Account tab is ported.
    await this.page.goto(`${this.baseUrl}/home`);
    await this.page.getByRole('link', { name: 'Create my own Space' })
      .or(this.page.getByRole('button', { name: 'Create my own Space' }))
      .first()
      .click();
    await expect(
      this.page.getByRole('dialog', { name: 'Create new Space' })
    ).toBeVisible({ timeout: 15_000 });
  }

  async verifyHostedSpacesVisible() {
    await expect(this.hostedSpacesHeading).toBeVisible();
  }
}
