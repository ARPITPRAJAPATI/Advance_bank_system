const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    type: 'OAuth2',
    user: process.env.EMAIL_USER,
    clientId: process.env.CLIENT_ID,
    clientSecret: process.env.CLIENT_SECRET,
    refreshToken: process.env.REFRESH_TOKEN,
  },
});

transporter.verify((error, success) => {
  if (error) {
    console.error('Error connecting to email server:', error);
  } else {
    console.log('Email server is ready to send messages');
  }
});

const sendEmail = async (to, subject, text, html) => {
  try {
    const info = await transporter.sendMail({
      from: `"Kube Pay" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      text,
      html,
    });

    console.log('Message sent: %s', info.messageId);
    console.log('Preview URL: %s', nodemailer.getTestMessageUrl(info));
  } catch (error) {
    console.error('Error sending email:', error);
  }
};

async function sendRegistrationEmail(userEmail, name) {
  const subject = "Welcome to Kube Pay 🚀";

  const text = `Hello ${name}, thank you for registering on Kube Pay.`;

  const html = `
    <div style="font-family: Arial; background:#f4f4f4; padding:20px;">
      <div style="max-width:600px; margin:auto; background:white; border-radius:10px; overflow:hidden;">
        
        <div style="background:#111827; color:white; padding:20px; text-align:center;">
          <h1>Welcome to Kube Pay 🚀</h1>
        </div>

        <div style="padding:20px;">
          <h2>Hello ${name}, 👋</h2>
          <p>Thank you for registering on our platform.</p>
          <p>We’re excited to have you on board 🎉</p>

          <div style="text-align:center; margin:20px;">
            <a href="http://localhost:8000"
              style="background:#4f46e5; color:white; padding:10px 20px; text-decoration:none; border-radius:5px;">
              Get Started
            </a>
          </div>

          <p>Cheers,<br><b>Kube Pay Team</b></p>
        </div>

      </div>
    </div>
    `;

  await sendEmail(userEmail, subject, text, html);
}
async function sendTransactionEmail(userEmail, name, amount, toAccount) {
  const subject = "Kube Pay Transaction Alert 🚨";
  const text = `Hello ${name}, a transaction of ₹${amount} has been made to account ${toAccount}.`;
  const html = `
      <div style="font-family: Arial; background:#f4f4f4; padding:20px;">
        <div style="max-width:600px; margin:auto; background:white; border-radius:10px; overflow:hidden;">
          
          <div style="background:#111827; color:white; padding:20px; text-align:center;">
            <h1>Transaction Alert 🚨</h1>
          </div>

          <div style="padding:20px;">
            <h2>Hello ${name}, 👋</h2>
            <p>A transaction has been made on your account.</p>
            <p><strong>Amount:</strong> ₹${amount}</p>
            <p><strong>To Account:</strong> ${toAccount}</p>
          </div>
        </div>
      </div>
    `;
  await sendEmail(userEmail, subject, text, html);
}
/**
 * FinCrime Step-Up Challenge: Send 6-Digit OTP Email
 */
async function sendTransferOtpEmail(userEmail, name, otp, amount, toAccount) {
  const subject = "KubePay Security Verification: High-Risk Transfer OTP 🚨";
  const text = `Hello ${name}, your OTP for authorizing transfer of ₹${amount} is ${otp}. Valid for 5 minutes.`;
  const html = `
      <div style="font-family: Arial, sans-serif; background:#f4f4f4; padding:20px;">
        <div style="max-width:550px; margin:auto; background:white; border-radius:10px; overflow:hidden; border: 1px solid #e5e7eb;">
          
          <div style="background:#dc2626; color:white; padding:20px; text-align:center;">
            <h2 style="margin:0;">Security Verification Required 🚨</h2>
            <p style="margin:5px 0 0 0; font-size:14px;">Suspicious or High-Value Transfer Pattern Detected</p>
          </div>

          <div style="padding:25px; color:#1f2937;">
            <p>Hello <b>${name}</b>,</p>
            <p>Our Risk Engine detected an unusual transfer attempt on your account:</p>
            
            <div style="background:#f9fafb; border:1px solid #e5e7eb; padding:12px; border-radius:6px; margin:15px 0;">
              <p style="margin:4px 0;"><strong>Amount:</strong> ₹${amount}</p>
              <p style="margin:4px 0;"><strong>Recipient Account:</strong> ${toAccount}</p>
            </div>

            <p style="text-align:center; margin:25px 0 10px 0;">Use the following One-Time Password (OTP) to authorize this transaction:</p>
            
            <div style="text-align:center;">
              <span style="display:inline-block; font-size:32px; font-weight:bold; letter-spacing:6px; color:#111827; background:#fee2e2; padding:12px 28px; border-radius:8px; border:2px dashed #dc2626;">
                ${otp}
              </span>
            </div>

            <p style="text-align:center; color:#6b7280; font-size:13px; margin-top:15px;">
              ⏱️ This OTP is strictly valid for <b>5 minutes</b>. Do not share this OTP with anyone, including bank staff.
            </p>
            
            <hr style="border:none; border-top:1px solid #e5e7eb; margin:20px 0;" />
            <p style="font-size:12px; color:#9ca3af; margin:0;">
              If you did not initiate this transaction, please immediately freeze your account via the KubePay mobile app or web portal.
            </p>
          </div>

        </div>
      </div>
    `;

  await sendEmail(userEmail, subject, text, html);
}
async function sendTransactionFailureEmail(userEmail, name, amount, toAccount) {
  const subject = "Kube Pay Transaction Alert 🚨";
  const text = `Hello ${name}, a transaction of ₹${amount} has failed.`;
  const html = `
      <div style="font-family: Arial; background:#f4f4f4; padding:20px;">
        <div style="max-width:600px; margin:auto; background:white; border-radius:10px; overflow:hidden;">
          <div style="padding:20px;">
            <h2>Transaction Failed</h2>
            <p>Your transfer of ₹${amount} to account ${toAccount} could not be completed.</p>
          </div>
        </div>
      </div>
    `;

  await sendEmail(userEmail, subject, text, html);
}

module.exports = {
  sendRegistrationEmail,
  sendTransactionEmail,
  sendTransactionFailureEmail,
  sendTransferOtpEmail
};
