require("dotenv").config();
const mongoose = require("mongoose");
const userModel = require("../models/user.model");
const accountModel = require("../models/account.model");

async function seedAdmin() {
    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME || "KubePay System Admin";

    if (!process.env.MONGO_URI) {
        throw new Error("MONGO_URI is required");
    }
    if (!email || !password) {
        throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD environment variables are required");
    }

    await mongoose.connect(process.env.MONGO_URI);

    try {
        let admin = await userModel.findOne({ email: email.toLowerCase().trim() });
        if (admin) {
            if (!admin.systemUser) {
                await userModel.updateOne({ _id: admin._id }, { $set: { systemUser: true } });
            }
            console.log(`Admin user verified: ${admin.email}`);
        } else {
            admin = await userModel.create({
                email,
                password,
                name,
                systemUser: true
            });
            console.log(`Admin user created: ${admin.email}`);
        }

        const existingAccount = await accountModel.findOne({ user: admin._id });
        if (!existingAccount) {
            const sysAcc = await accountModel.create({
                user: admin._id,
                currency: "INR",
                status: "ACTIVE"
            });
            console.log(`System liquidity account created: ${sysAcc._id}`);
        }
    } finally {
        await mongoose.disconnect();
    }
}

seedAdmin().catch((err) => {
    console.error("Admin seed failed:", err.message);
    process.exit(1);
});
