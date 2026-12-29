
import "server-only";
import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
} from "node:crypto";

import { requireEnvironmentVariable } from "./index";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function getEncryptionKey(): Buffer {
    const key = Buffer.from(
        requireEnvironmentVariable("TOKEN_ENCRYPTION_KEY"),
        "base64"
    );

    if (key.length !== 32) {
        throw new Error("TOKEN_ENCRYPTION_KEY must be a 32-byte base64 key");
    }

    return key;
}

export function encryptToken(plainText: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, getEncryptionKey(), iv);

    const encrypted = Buffer.concat([
        cipher.update(plainText, "utf8"),
        cipher.final(),
    ]);

    const authTag = cipher.getAuthTag();

    return [
        "v1",
        iv.toString("base64url"),
        authTag.toString("base64url"),
        encrypted.toString("base64url"),
    ].join(".");
}

export function decryptToken(encryptedToken: string): string {
    const [version, ivEncoded, tagEncoded, dataEncoded] =
        encryptedToken.split(".");

    if (
        version !== "v1" ||
        !ivEncoded ||
        !tagEncoded ||
        !dataEncoded
    ) {
        throw new Error("Invalid encrypted token format");
    }

    const iv = Buffer.from(ivEncoded, "base64url");
    const authTag = Buffer.from(tagEncoded, "base64url");
    const encrypted = Buffer.from(dataEncoded, "base64url");

    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
        throw new Error("Invalid encrypted token data");
    }

    const decipher = createDecipheriv(
        ALGORITHM,
        getEncryptionKey(),
        iv
    );

    decipher.setAuthTag(authTag);

    return Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
    ]).toString("utf8");
}
