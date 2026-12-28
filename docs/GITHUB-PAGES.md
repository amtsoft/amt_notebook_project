# Deploying to GitHub Pages

AMT Notebook is a static Vite application. The Pages workflow builds and publishes it from `main`. The expected URL for this repository is https://amtsoft.github.io/amt_notebook_project/ .

## Enable deployment

In the repository, open Settings → Pages → Build and deployment and select **GitHub Actions** as the source. The workflow runs on pushes to `main` and can also be started from Actions → Deploy AMT Notebook to GitHub Pages → Run workflow. Check the deployment job for the actual URL.

## Test the Pages build locally

Run `npm ci`, `npm test`, then `npm run build -- --mode github-pages`.
Run `npm run preview -- --mode github-pages` and open the displayed address at `/amt_notebook_project/`. The preview must use the same mode as the build. Normal development with `npm run dev` remains unchanged.

## Your notebooks

GitHub hosts the application files. Each browser keeps its own library in IndexedDB. The hosted site has a different origin from localhost, so existing local notebooks will not appear automatically. Back up the library from the old address and restore it at the hosted address. Verify the restored content before removing any original data. Browser storage can be cleared or evicted, so retain independent backups.

## Troubleshooting

- A blank screen or missing assets can indicate an incorrect Vite base path. The Pages build expects the repository path `/amt_notebook_project/`. Update the Vite configuration if the repository is renamed.
- For PDF errors, check the browser console and network panel for the PDF.js worker and resource URLs.
- For failed deployments, inspect the Actions log and confirm Pages is configured to use GitHub Actions.
- If notebooks are missing, check that you are using the same browser and site origin. Restore from a backup if needed. Avoid clearing browser data while investigating.

## Device smoke test

On the hosted HTTPS URL, import a test PDF, annotate it, close and reopen it, refresh the page and verify the edits. Create a test notebook with a table and image, back up the library, and verify restoration in a separate browser profile. On iPad, also test Pencil input, scrolling, split view and saving after closing and reopening Safari. Use test data for restore checks.
