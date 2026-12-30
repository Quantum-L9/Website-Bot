# A two-sided lead form for a new client

One file states the form: who it is for, what each kind of visitor is asked, and every word they read.
The contact page and the sheet for the form's provider are both made from it.

1. Copy `lead-form.yaml` to the client's inputs. Set `client_id` and `route` to the DomainSpec's own, and
   replace every word a visitor reads.
2. Check it, and write the review page and the setup sheet:

   ```bash
   npx tsx scripts/lead-form.ts --form inputs/<client>/lead-form.yaml --out <dir>
   ```

   `preview.html` is the whole form to try and approve; it sends nothing. `setup.md` and one
   `<path>.prompt.txt` for each path are what a person needs at the provider.
3. Name the file in the DomainSpec. The contact page takes its paths from it:

   ```yaml
   seo_contract:
     contact_route: /contact
     contact_email: hello@example.com
     contact_form:
       provider: cognito_forms
       lead_form: inputs/<client>/lead-form.yaml
       match_site_style: true
   ```

   The contact route uses the `contact` component. `contact_form` is the site's own form and needs a
   `lead_form_action`.

   Until the provider's forms exist, the page shows both sides and the file's `states.unbound` text.
4. Make the forms by `setup.md`, then add `embed_urls` with the address of each. A link to
   `/contact#start-project` opens that side.

The provider owns the form a visitor fills in, its emails and its entries. The builder sends nothing and
changes nothing there. A rule written only as help text, such as "Not sure stands alone", is not enforced.
The shape of the file is `schemas/lead-form.schema.json`; `src/realization/leadForm.ts` checks the rest.
