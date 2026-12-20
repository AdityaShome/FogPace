# FogPace AWS Deployment (Free-Tier / Zero-Spend Setup)

## Free-Tier Guardrails Built into `infra/template.yaml`
- **DynamoDB (Always Free):** All 8 tables use `PROVISIONED` billing totaling **21 RCU + 18 WCU** (under AWS's **25 RCU / 25 WCU / 25 GB Always-Free** cap). TTLs auto-expire `reports` (15 min), `live_riders` (120 s), `station_obs` (48 h), and `rosters` history (30 d).
- **AWS Lambda (Always Free):** 256 MB on background jobs / 512 MB on API (`~11.5k` scheduled invocations/month, well under **1M requests + 400k GB-s/month Always Free**). `.samignore` excludes tests and caches from deployment bundles.
- **CloudWatch Logs (Always Free):** Explicit `LogGroup`s with `RetentionInDays: 7` keep storage well under **5 GB/month**.
- **Cognito (Always Free):** Standard User Pool (`10,000 MAUs` Always Free; no paid advanced-security add-ons).
- **API Gateway HTTP API:** **1M calls/month** Free Tier for 12 months (after 12 months, $1.00 per million requests).
- **Zero-Spend Budget Alert:** Pass `BudgetAlertEmail=you@example.com` to get an email alert if spend exceeds **$0.01/month**.
- *(Note: `sam deploy --resolve-s3` uses an S3 deployment bucket, covered by the 12-month 5 GB S3 Free Tier; after 12 months, delete old deployment artifacts or run `sam delete` when done.)*

---

## One-Command Deploy

Prereqs: AWS CLI (configured with `aws configure`), AWS SAM CLI, and `make`.

```bash
sam build -t infra/template.yaml --config-file infra/samconfig.toml
sam deploy --config-file infra/samconfig.toml --parameter-overrides BudgetAlertEmail=you@example.com
```

`SeedCustomResource` runs automatically during `sam deploy` to populate `JunctionsTable`, `OfficersTable`, and initial Open-Meteo weather/fusion.

### Verify Deployment
```bash
API_URL=$(aws cloudformation describe-stacks --stack-name fogpace --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl -sf "$API_URL/health"
```

### Create Cognito Users (`rider` / `police`)
```bash
POOL_ID=$(aws cloudformation describe-stacks --stack-name fogpace --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)
aws cognito-idp admin-create-user --user-pool-id "$POOL_ID" --username rider@example.com --user-attributes Name=email,Value=rider@example.com Name=email_verified,Value=true
aws cognito-idp admin-set-user-password --user-pool-id "$POOL_ID" --username rider@example.com --password "ChangeMe123!" --permanent
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL_ID" --username rider@example.com --group-name rider
```
*(Repeat with `police@example.com` and `--group-name police`.)*

### Connect Frontend (Free Hosting: GitHub Pages or AWS Amplify Free Tier)
Set these build env vars using the CloudFormation stack outputs (`ApiUrl`, `UserPoolClientId`):
```env
VITE_API_URL=<ApiUrl output>
VITE_COGNITO_REGION=ap-south-1
VITE_COGNITO_CLIENT_ID=<UserPoolClientId output>
```

### Tear Down (Avoid Any Post-Trial Charges)
```bash
sam delete --stack-name fogpace
```
