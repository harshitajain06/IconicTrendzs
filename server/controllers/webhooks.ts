import { Request, Response } from "express";
import { verifyWebhook } from "@clerk/express/webhooks";
import User from "../models/User.js";
import Address from "../models/Address.js";
import Cart from "../models/Cart.js";
import Product from "../models/Product.js";
import Review from "../models/Review.js";
import Wishlist from "../models/Wishlist.js";

// Account deleted in Clerk: remove personal data, keep order records.
const deleteUserData = async (clerkId: string) => {
    const user = await User.findOne({ clerkId });
    if (!user) return;

    const reviewed = await Review.find({ user: user._id }).distinct("product");

    await Promise.all([
        Address.deleteMany({ user: user._id }),
        Cart.deleteMany({ user: user._id }),
        Wishlist.deleteMany({ user: user._id }),
        Review.deleteMany({ user: user._id }),
    ]);

    for (const productId of reviewed) {
        const reviews = await Review.find({ product: productId });
        const count = reviews.length;
        const average = count ? reviews.reduce((sum, r) => sum + r.rating, 0) / count : 0;
        await Product.findByIdAndUpdate(productId, {
            "ratings.average": Math.round(average * 10) / 10,
            "ratings.count": count,
        });
    }

    // Orders still point at this record, so anonymise it instead of removing it.
    // It is done last: if anything above fails, Clerk's retry can still find the user.
    // The placeholder email is unique and frees the real one for a new signup.
    await User.updateOne(
        { _id: user._id },
        {
            $set: { name: "Deleted user", email: `deleted-${user._id}@deleted.invalid`, role: "user" },
            $unset: { clerkId: 1, image: 1 },
        }
    );
};

export const clerkWebhook = async (req: Request, res: Response) => {
    try {
        const evt: any = await verifyWebhook(req);

        if (evt.type === "user.created" || evt.type === "user.updated") {
            const user = await User.findOne({ clerkId: evt.data.id });

            const userData = {
                clerkId: evt.data.id,
                email: evt.data?.email_addresses[0]?.email_address,
                name: evt.data?.first_name + " " + evt.data?.last_name,
                image: evt.data?.image_url,
            };

            if (user) {
                await User.findOneAndUpdate({ clerkId: evt.data.id }, userData);
            } else {
                await User.create(userData);
            }
        }

        if (evt.type === "user.deleted") {
            await deleteUserData(evt.data.id);
        }

        return res.json({ success: true, message: "Webhook received" });
    } catch (err) {
        console.error("Error verifying webhook:", err);
        return res.status(400).json({ success: false, message: "Error verifying webhook" });
    }
};
