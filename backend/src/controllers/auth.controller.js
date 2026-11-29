const userModel = require("../models/user.model")
const jwt = require("jsonwebtoken");
const emailService = require("../services/email.service")
const auditService = require("../services/audit.service")
const tokenBlacklistModel = require("../models/blackList.model");

const COOKIE_OPTIONS = {
    httpOnly: true, 
    secure: process.env.NODE_ENV === "production", 
    sameSite: "lax", 
    maxAge: 3 * 24 * 60 * 60 * 1000 
};
async function userRegisterController(req, res) {
    try {
        const { email, password, name } = req.body

        const isExists = await userModel.findOne({
            email: email
        })

        if (isExists) {
            return res.status(422).json({
                message: "user already exists",
                status: "failed"
            })
        }
        const user = await userModel.create({
            email,
            password,
            name,
            // Never auto-promote public registrants; admins must be provisioned via seedAdmin script
            systemUser: false
        });

        const token = jwt.sign({
            userId: user._id,

        }, process.env.JWT_SECRET, { expiresIn: "3d" })

        res.cookie("token", token, COOKIE_OPTIONS)

        res.status(201).json({
            message: "user registered",
            user: {
                _id: user._id,
                email: user.email,
                name: user.name,
                systemUser: user.systemUser
            }
        })
        try {
            await emailService.sendRegistrationEmail(user.email, user.name)
        } catch (emailErr) {
            console.error("Non-blocking email registration error:", emailErr);
        }
    } catch (err) {
        console.error("Registration error:", err);
        const isValidation = err.name === "ValidationError" || err.code === 11000;
        return res.status(isValidation ? 400 : 500).json({
            message: isValidation ? "Invalid registration details provided" : "Registration failed"
        });
    }
}

async function userLoginController(req, res) {
    const { email, password } = req.body

    const user = await userModel.findOne({ email }).select("+password")

    if (!user) {
        
        await auditService.logAudit({
            action: 'LOGIN_ATTEMPT',
            details: { email, reason: "User not found" },
            status: 'FAILED',
            req
        });

        return res.status(401).json({
            message: "Email or password is wrong"
        })
    }
    const isValid = await user.comparePassword(password)

    if (!isValid) {
        
        await auditService.logAudit({
            user: user._id,
            action: 'LOGIN_ATTEMPT',
            details: { email, reason: "Invalid password" },
            status: 'FAILED',
            req
        });

        return res.status(401).json({
            message: "email or password is INVALID"
        })
    }

    
    await auditService.logAudit({
        user: user._id,
        action: 'LOGIN_ATTEMPT',
        details: { email: user.email },
        status: 'SUCCESS',
        req
    });
    const token = jwt.sign({
        userId: user._id,

    }, process.env.JWT_SECRET, { expiresIn: "3d" })

    res.cookie("token", token, COOKIE_OPTIONS)

    res.status(200).json({
        message: "user logined",
        user: {
            _id: user._id,
            email: user.email,
            name: user.name,
            systemUser: user.systemUser
        }
    })
};

async function userLogoutController(req, res) {
    const token = req.cookies.token ||
        (req.headers.authorization && req.headers.authorization.split(" ")[1]);

    if (!token) {
        return res.status(401).json({ message: "unAuth user , token is missing" })
    }
    res.clearCookie("token", COOKIE_OPTIONS);

    await tokenBlacklistModel.create({
        token: token
    })
    res.status(200).json({
        message: "user logged out"
    })
}

module.exports = {
    userRegisterController,
    userLoginController,
    userLogoutController
}
