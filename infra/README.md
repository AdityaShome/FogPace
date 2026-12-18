# Deploy (one command after setup)

Prereqs: AWS credentials, AWS SAM CLI, Docker or WSL (the layer uses `make`).

    sam build -t infra/template.yaml
    sam deploy --guided --stack-name fogpace   # first time; then plain `sam deploy`
    aws lambda invoke --function-name <SeedFunction output> out.json   # load junctions + officers

Create users: add them to the `rider` or `police` group in Cognito. Clients must send the **ID token** in `Authorization: Bearer ...`.
