from typing import Optional
from pydantic import BaseModel, EmailStr


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class UserRegister(BaseModel):
    email: EmailStr
    password: str
    # True: create a new account with this user as its root (owner).
    # False: the user waits until an account's root adds them.
    create_account: bool = False
    account_name: Optional[str] = None


class PasswordReset(BaseModel):
    email: EmailStr


class SendCode(BaseModel):
    # used for sending OTPs or email verification codes
    email: EmailStr | None = None
    mobile: str | None = None


class TokenRefresh(BaseModel):
    # Optional so cookie-only refresh/logout requests don't 422 when body is empty
    refresh_token: str | None = None


class EmailVerification(BaseModel):
    email: EmailStr
    code: str


class OTPVerification(BaseModel):
    email: EmailStr | None = None
    otp: str
