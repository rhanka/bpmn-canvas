# Agent instructions

## npm Trusted Publishers (owner rule, 16/12/2026)

The conductor of this repo configures the npm Trusted Publishers of ALL packages published from this repo, including future ones: add, edit and delete, in the owner's Chrome (CDP 9222), clicks included (« Add trusted publisher » / « Set up connection », « Save changes »). The owner only touches the 2FA security key; never ask the owner to click.
Fields: GitHub Actions, organization `rhanka`, repository = this repo, workflow file = `.github/workflows/release.yml`, environment empty unless the workflow declares one.
Owner verbatims: « tu as le mandat pour le faire pour TOUS les paquets y compris futurs du repo comme TOUS les conductors » ; « je fais que le 2FA et c'est la méthode depuis 12 mois ».
This rule is specific to repos that publish npm packages; it is not part of the generic h2a harness.
