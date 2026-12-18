import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  PutBucketLifecycleConfigurationCommand,
} from "@aws-sdk/client-s3";
import { setTimeout as delay } from "node:timers/promises";
const client = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
});
const Bucket = "evidence";
for (let attempt = 0; ; attempt++) {
  try {
    try {
      await client.send(new HeadBucketCommand({ Bucket }));
    } catch (error) {
      if (
        (error as { $metadata?: { httpStatusCode: number } }).$metadata
          ?.httpStatusCode !== 404
      )
        throw error;
      await client.send(new CreateBucketCommand({ Bucket }));
    }
    await client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: "expire-evidence",
              Status: "Enabled",
              Filter: { Prefix: "" },
              Expiration: { Days: 30 },
            },
          ],
        },
      }),
    );
    break;
  } catch (error) {
    if (attempt >= 30) throw error;
    await delay(1000);
  }
}
