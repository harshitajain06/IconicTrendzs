import { clerkClient } from "@clerk/express";
import User from "../models/User.js";
import { Request, Response, NextFunction } from "express";

export const protect = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { userId } = await req.auth();

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Not authorized",
            });
        }

        let user = await User.findOne({ clerkId: userId });

        // First login → create DB user ( if webhook fails )
        if (!user) {
            const clerkUser = await clerkClient.users.getUser(userId);
            const emailAddress = clerkUser.primaryEmailAddress ?? clerkUser.emailAddresses?.[0];
            const email = emailAddress?.emailAddress;

            if (!email) {
                return res.status(401).json({
                    success: false,
                    message: "Email not found",
                });
            }

            // Same person signed up again (e.g. deleted in Clerk, record still here):
            // move the existing record to the new Clerk ID. Verified emails only,
            // otherwise anyone could claim another person's record.
            const existing = await User.findOne({ email });

            if (existing) {
                if (emailAddress?.verification?.status !== "verified") {
                    return res.status(401).json({
                        success: false,
                        message: "Email not verified",
                    });
                }
                existing.clerkId = userId;
                user = await existing.save();
            } else {
                user = await User.create({
                    name: `${clerkUser.firstName || ""} ${clerkUser.lastName || ""}`.trim() || "User",
                    email,
                    clerkId: userId,
                });
            }
        }

        req.user = user;
        next();
    } catch (err) {
        console.error("Auth error:", err);
        res.status(500).json({
            success: false,
            message: "Authentication failed",
        });
    }
};

export const authorize = (...roles: string[]) => {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "User role is not authorized to access this route",
            });
        }
        next();
    };
};
