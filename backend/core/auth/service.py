"""
MachineCare Core - Authentication Subsystem (Fail-Closed)
Handles cryptographic JWT verification, session guards, and user identity extraction.
"""

from typing import Optional, Dict, Any
import jwt


class AuthService:
    """
    Manages cryptographic token verification and session extraction.
    Always fails closed when JWT secret is missing or signature verification fails.
    """

    def __init__(self, jwt_secret: Optional[str] = None):
        self.jwt_secret = jwt_secret

    def verify_token(self, token: str) -> Dict[str, Any]:
        """
        Decodes and cryptographically verifies a JWT token.
        Never accepts unsigned or unverified tokens.
        """
        if not token:
            raise ValueError("Token cannot be empty")
        if not self.jwt_secret:
            raise ValueError("Server JWT verification secret (SUPABASE_JWT_SECRET) is not configured")

        clean_token = token.replace("Bearer ", "").strip()
        try:
            return jwt.decode(
                clean_token,
                self.jwt_secret,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )
        except Exception as e:
            raise ValueError(f"Invalid authentication token: {str(e)}")

    def extract_user_context(self, token: str) -> Dict[str, Any]:
        """Extracts user ID, email, and server-signed organization context from verified claims."""
        claims = self.verify_token(token)
        app_meta = claims.get("app_metadata") or {}
        return {
            "user_id": claims.get("sub") or claims.get("user_id"),
            "email": claims.get("email"),
            # Prefer server-controlled app_metadata / top-level org claim; never trust mutable user_metadata
            "organization_id": claims.get("org_id") or claims.get("organisation_id") or app_meta.get("organisation_id"),
            "role": app_meta.get("role") or claims.get("role") or "viewer",
        }
